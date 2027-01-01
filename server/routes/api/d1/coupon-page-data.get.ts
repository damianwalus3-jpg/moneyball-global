import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
  type D1DatabaseBinding,
} from "../../../utils/d1-auth";
import {
  attachD1CouponLedgerAggregates,
  buildD1CouponPageData,
  type D1CouponLedgerAggregate,
} from "../../../utils/d1-coupon-page";
import { D1_QUERY_CHUNK_SIZE } from "../../../utils/d1-query-chunk";
import { COUPON_PAGE_COUPON_LIMIT, buildD1CouponLegQueries } from "../../../utils/d1-coupon-page-queries";
import { buildD1CouponLedgerQueries } from "../../../utils/d1-coupon-ledger";
import { buildD1CouponPredictionMatchQueries } from "../../../utils/d1-coupon-predictions";
import { classifyD1ApiFootballCooldownReadError } from "../../../utils/d1-api-football-circuit-breaker";
import { withD1PreflightReadRetry } from "../../../utils/d1-preflight-read-retry";
import { isEligibleEuropeanMatch } from "../../../../src/lib/domain";
import { addCalendarDaysToDayKey, brusselsDayKey, brusselsInputToISO } from "../../../../src/lib/time";
import type { Gender } from "../../../../src/lib/types";

// Every IN query also binds owner_id, so the ID chunk must leave one slot free.
const QUERY_CHUNK = D1_QUERY_CHUNK_SIZE;

class CouponPageQueryError extends Error {
  constructor(readonly stage: string, readonly diagnosticCode: string) {
    super("Coupon page query failed at " + stage + " (" + diagnosticCode + ")");
  }
}
async function atStage<T>(stage: string, operation: Promise<T>): Promise<T> {
  try { return await operation; }
  catch (error) {
    const diagnosticCode = classifyD1ApiFootballCooldownReadError(error);
    console.error("[coupon-page-data] " + stage, {
      diagnostic_code: diagnosticCode,
      detail: error instanceof Error ? error.message.slice(0, 180) : "unknown",
    });
    throw new CouponPageQueryError(stage, diagnosticCode);
  }
}


async function atStageRead<T>(stage: string, operation: () => Promise<T>): Promise<T> {
  return atStage(stage, withD1PreflightReadRetry(operation));
}

async function readCouponLedger(
  db: D1DatabaseBinding,
  ownerId: string,
  couponIds: string[],
): Promise<D1CouponLedgerAggregate[]> {
  const output: D1CouponLedgerAggregate[] = [];
  const queries = buildD1CouponLedgerQueries(ownerId, couponIds);
  for (const query of queries) {
    const page = await withD1PreflightReadRetry(() =>
      db.prepare(query.sql).bind(...query.bindings).all<D1CouponLedgerAggregate>(),
    );
    output.push(...(page.results ?? []));
  }
  return output;
}

async function selectByIds(
  db: D1DatabaseBinding,
  table: "matches" | "predictions" | "match_results",
  idColumn: "id" | "match_id",
  ownerId: string,
  ids: string[],
): Promise<Record<string, unknown>[]> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; offset < uniqueIds.length; offset += QUERY_CHUNK) {
    const chunk = uniqueIds.slice(offset, offset + QUERY_CHUNK);
    const placeholders = chunk.map(() => "?").join(",");
    const result = await withD1PreflightReadRetry(() => db.prepare(
      "SELECT * FROM " + table +
        " WHERE owner_id = ? AND " + idColumn + " IN (" + placeholders + ")",
    ).bind(ownerId, ...chunk).all<Record<string, unknown>>());
    rows.push(...(result.results ?? []));
  }
  return rows;
}

async function selectCouponLegs(
  db: D1DatabaseBinding,
  ownerId: string,
  couponIds: string[],
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (const query of buildD1CouponLegQueries(ownerId, couponIds)) {
    const page = await withD1PreflightReadRetry(() =>
      db.prepare(query.sql).bind(...query.bindings).all<Record<string, unknown>>(),
    );
    rows.push(...(page.results ?? []));
  }
  return rows;
}

async function selectPredictionsForMatches(
  db: D1DatabaseBinding,
  ownerId: string,
  matchIds: string[],
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  const queries = buildD1CouponPredictionMatchQueries(ownerId, matchIds);
  for (const query of queries) {
    const page = await withD1PreflightReadRetry(() => db.prepare(query.sql)
      .bind(...query.bindings)
      .all<Record<string, unknown>>());
    rows.push(...(page.results ?? []));
  }
  return rows;
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB;
  const predictionsA = env?.PREDICTIONS_A;
  const predictionsB = env?.PREDICTIONS_B;
  if (!db || !predictionsA || !predictionsB) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }

  try {
    const user = await atStage(
      "session_lookup",
      withD1PreflightReadRetry(() => getSessionUser(db, request)),
    );
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const day = brusselsDayKey(new Date());
    const tomorrow = addCalendarDaysToDayKey(day, 1);
    const dayAfterTomorrow = addCalendarDaysToDayKey(day, 2);
    const from = brusselsInputToISO(day + "T00:00");
    const to = brusselsInputToISO(dayAfterTomorrow + "T00:00");
    if (!from || !to) {
      return jsonResponse({ ok: false, error: "BRUSSELS_DAY_RANGE_INVALID" }, 503);
    }

    const nowIso = new Date().toISOString();

    // These reads share the same operational D1 database. Serialize them to
    // avoid a burst of simultaneous scans immediately after the daily scan.
    const matchesResult = await atStageRead(
      "load_today_and_tomorrow_matches",
      () => db.prepare(
        "SELECT * FROM matches WHERE owner_id = ? AND " +
          "((kickoff_at >= ? AND kickoff_at < ?) OR (kickoff_at IS NULL AND kickoff_date BETWEEN ? AND ?)) " +
          "ORDER BY COALESCE(kickoff_at, kickoff_date) ASC, id ASC",
      ).bind(user.id, from, to, day, tomorrow).all<Record<string, unknown>>(),
    );
    const couponsResult = await atStageRead(
      "load_coupons",
      () => db.prepare(
        "SELECT * FROM coupons WHERE owner_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
      ).bind(user.id, COUPON_PAGE_COUPON_LIMIT + 1).all<Record<string, unknown>>(),
    );
    const couponRows = couponsResult.results ?? [];
    const couponHistoryTruncated = couponRows.length > COUPON_PAGE_COUPON_LIMIT;
    const selectedCoupons = couponRows.slice(0, COUPON_PAGE_COUPON_LIMIT);
    const couponIds = selectedCoupons
      .map(row => String(row["id"] ?? ""))
      .filter(Boolean);
    const legs = await atStage(
      "load_coupon_legs_for_recent_coupons",
      selectCouponLegs(db, user.id, couponIds),
    );
    const couponLedgerRows = await atStage(
      "load_coupon_ledger",
      readCouponLedger(db, user.id, couponIds),
    );
    const proposalsResult = await atStageRead(
      "load_waiting_coupon_proposals",
      () => db.prepare(
        "SELECT * FROM coupon_proposals WHERE owner_id=? AND target_date IN (?,?) " +
          "AND status='WAITING_FOR_ODDS' AND expires_at>? ORDER BY target_date ASC,created_at DESC",
      ).bind(user.id, day, tomorrow, nowIso).all<Record<string, unknown>>(),
    );

    // The coupon generator needs both today's and tomorrow's fixtures so it can
    // validate either target date. The Matches page keeps its own date-scoped read.
    const todayMatches = (matchesResult.results ?? []).filter((row) =>
      isEligibleEuropeanMatch({
        country: typeof row["country"] === "string" ? row["country"] : null,
        competition: typeof row["competition"] === "string" ? row["competition"] : null,
        league: typeof row["league"] === "string" ? row["league"] : null,
        gender: typeof row["gender"] === "string" ? row["gender"] as Gender : null,
        home_team: String(row["home_team"] ?? ""),
        away_team: String(row["away_team"] ?? ""),
        source: typeof row["source"] === "string" ? row["source"] : "",
        external_id: typeof row["external_id"] === "string" ? row["external_id"] : null,
      }),
    );
    const todayMatchIds = todayMatches.map((row) => String(row["id"]));
    const coupons = attachD1CouponLedgerAggregates(
      selectedCoupons,
      couponLedgerRows,
    );
    const linkedPredictionIds = legs.map((leg) => String(leg["prediction_id"] ?? "")).filter(Boolean);

    // The coupon-leg lookup and current-match prediction lookup share the
    // operational D1 database. Serialize those two reads so they do not
    // compete in the same D1 resource window. Each current-match read now
    // uses the predictions_owner_match_idx directly in one query per chunk.
    const linkedPredictions = await atStage(
      "load_linked_predictions_main",
      selectByIds(db, "predictions", "id", user.id, linkedPredictionIds),
    );
    const mainTodayPredictions = await atStage(
      "load_today_predictions_main",
      selectPredictionsForMatches(db, user.id, todayMatchIds),
    );
    // The two prediction shards are independent D1 databases, so parallel
    // reads here do not contend with the operational main database.
    const [shardATodayPredictions, shardBTodayPredictions] = await Promise.all([
      atStage("load_today_predictions_shard_a", selectPredictionsForMatches(predictionsA, user.id, todayMatchIds)),
      atStage("load_today_predictions_shard_b", selectPredictionsForMatches(predictionsB, user.id, todayMatchIds)),
    ]);

    const allPredictionRows = new Map<string, Record<string, unknown>>();
    for (const row of [
      ...linkedPredictions,
      ...mainTodayPredictions,
      ...shardATodayPredictions,
      ...shardBTodayPredictions,
    ]) {
      allPredictionRows.set(String(row["id"]), row);
    }

    const allMatchIds = [...new Set([
      ...todayMatchIds,
      // Saved coupon legs carry a canonical match fallback even when an old
      // linked prediction row has already disappeared from the main/shard data.
      ...legs.map((leg) => String(leg["match_id"] ?? "")),
      ...[...allPredictionRows.values()].map((row) => String(row["match_id"] ?? "")),
    ].filter(Boolean))];

    const historicalMatches = await atStage(
      "load_historical_matches",
      selectByIds(db, "matches", "id", user.id, allMatchIds),
    );
    const results = await atStage(
      "load_match_results",
      selectByIds(db, "match_results", "match_id", user.id, allMatchIds),
    );
    const proposalRows = proposalsResult.results ?? [];
    const proposalIds = proposalRows.map(row => String(row["id"] ?? "")).filter(Boolean);
    const proposalLegRows = proposalIds.length
      ? await atStageRead("load_waiting_coupon_proposal_legs", () => db.prepare(
          "SELECT * FROM coupon_proposal_legs WHERE owner_id=? AND proposal_id IN (" +
            proposalIds.map(() => "?").join(",") + ") ORDER BY proposal_id ASC,leg_number ASC",
        ).bind(user.id, ...proposalIds).all<Record<string, unknown>>())
      : { results: [] as Record<string, unknown>[], success: true };

    const data = buildD1CouponPageData({
      todayMatches,
      historicalMatches,
      linkedPredictions,
      todayPredictions: [
        ...mainTodayPredictions,
        ...shardATodayPredictions,
        ...shardBTodayPredictions,
      ],
      coupons,
      legs,
      results,
    });
    data.history_truncated = couponHistoryTruncated;
    data.proposals = proposalRows as never;
    data.proposal_legs = proposalLegRows.results as never;

    return jsonResponse({
      ok: true,
      day,
      data,
      sources: {
        operational: "moneyball-global-db",
        predictions: [
          "moneyball-global-db",
          "moneyball-predictions-a-db",
          "moneyball-predictions-b-db",
        ],
      },
    });
  } catch (error) {
    const stage = error instanceof CouponPageQueryError ? error.stage : "assemble_response";
    const diagnosticCode = error instanceof CouponPageQueryError
      ? error.diagnosticCode
      : classifyD1ApiFootballCooldownReadError(error);
    console.error("[coupon-page-data] request failed at " + stage, {
      diagnostic_code: diagnosticCode,
      detail: error instanceof Error ? error.message.slice(0, 180) : "unknown",
    });
    return jsonResponse({
      ok: false,
      error: "COUPON_PAGE_QUERY_FAILED",
      diagnostic_stage: stage,
      diagnostic_code: diagnosticCode,
    }, 503);
  }
});
