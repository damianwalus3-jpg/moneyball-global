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
import { buildD1CouponPredictionMatchQueries } from "../../../utils/d1-coupon-predictions";
import { classifyD1ApiFootballCooldownReadError } from "../../../utils/d1-api-football-circuit-breaker";
import { withD1PreflightReadRetry } from "../../../utils/d1-preflight-read-retry";
import { isEligibleEuropeanMatch } from "../../../../src/lib/domain";
import { addCalendarDaysToDayKey, brusselsDayKey, brusselsInputToISO } from "../../../../src/lib/time";
import type { Gender } from "../../../../src/lib/types";

// Every IN query also binds owner_id, so the ID chunk must leave one slot free.
const QUERY_CHUNK = D1_QUERY_CHUNK_SIZE;

function subtractCalendarDaysFromDayKey(dayKey: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey) || !Number.isSafeInteger(days) || days < 0 || days > 366) {
    throw new Error("Nieprawidłowa data lub zakres dni.");
  }
  const date = new Date(dayKey + "T00:00:00.000Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dayKey) {
    throw new Error("Nieprawidłowy dzień kalendarza.");
  }
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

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
    const result = await db.prepare(
      "SELECT * FROM " + table +
        " WHERE owner_id = ? AND " + idColumn + " IN (" + placeholders + ")",
    ).bind(ownerId, ...chunk).all<Record<string, unknown>>();
    rows.push(...(result.results ?? []));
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
    const page = await db.prepare(query.sql)
      .bind(...query.bindings)
      .all<Record<string, unknown>>();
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
    const modelTrackingStartDay = subtractCalendarDaysFromDayKey(day, 90);
    const [matchesResult, couponsResult, legsResult, couponLedgerResult, proposalsResult] = await Promise.all([
      atStage("load_today_and_tomorrow_matches", db.prepare(
        "SELECT * FROM matches WHERE owner_id = ? AND " +
          "((kickoff_at >= ? AND kickoff_at < ?) OR (kickoff_at IS NULL AND kickoff_date BETWEEN ? AND ?)) " +
          "ORDER BY COALESCE(kickoff_at, kickoff_date) ASC, id ASC",
      ).bind(user.id, from, to, day, tomorrow).all<Record<string, unknown>>()),
      atStage("load_coupons", db.prepare(
        "SELECT * FROM coupons WHERE owner_id = ? ORDER BY created_at DESC",
      ).bind(user.id).all<Record<string, unknown>>()),
      atStage("load_coupon_legs", db.prepare(
        "SELECT * FROM coupon_legs WHERE owner_id = ? ORDER BY created_at ASC, leg_number ASC",
      ).bind(user.id).all<Record<string, unknown>>()),
      atStage("load_coupon_ledger", db.prepare(
        "SELECT coupon_id, " +
          "SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'return' THEN amount ELSE 0 END) AS recorded_return, " +
          "SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'return' THEN 1 ELSE 0 END) AS return_transaction_count, " +
          "SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'stake' THEN amount ELSE 0 END) AS recorded_stake, " +
          "SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'stake' THEN 1 ELSE 0 END) AS stake_transaction_count " +
          "FROM bankroll_transactions WHERE owner_id = ? AND coupon_id IS NOT NULL " +
          "AND lower(COALESCE(transaction_type, '')) IN ('stake','return') GROUP BY coupon_id",
      ).bind(user.id).all<D1CouponLedgerAggregate>()),
      atStage("load_coupon_proposals_for_tracking_and_odds", db.prepare(
        "SELECT * FROM coupon_proposals WHERE owner_id=? AND status='WAITING_FOR_ODDS' AND expires_at>? AND (" +
          "(tracking_mode='MODEL_TRACKING' AND target_date>=?) OR " +
          "(tracking_mode='WAITING_FOR_ODDS' AND target_date IN (?,?))) " +
          "ORDER BY target_date ASC,created_at DESC LIMIT 300",
      ).bind(user.id, nowIso, modelTrackingStartDay, day, tomorrow).all<Record<string, unknown>>()),
    ]);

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
      couponsResult.results ?? [],
      couponLedgerResult.results ?? [],
    );
    const legs = legsResult.results ?? [];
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

    const proposalRows = proposalsResult.results ?? [];
    const proposalIds = proposalRows.map(row => String(row["id"] ?? "")).filter(Boolean);
    const proposalLegRows = proposalIds.length
      ? await atStage("load_coupon_proposal_legs", db.prepare(
          "SELECT * FROM coupon_proposal_legs WHERE owner_id=? AND proposal_id IN (" +
            proposalIds.map(() => "?").join(",") + ") ORDER BY proposal_id ASC,leg_number ASC",
        ).bind(user.id, ...proposalIds).all<Record<string, unknown>>())
      : { results: [] as Record<string, unknown>[], success: true };

    const allMatchIds = [...new Set([
      ...todayMatchIds,
      // Saved coupon legs and model-tracking picks need their match and verified result
      // loaded even after the fixture's target day has passed.
      ...legs.map((leg) => String(leg["match_id"] ?? "")),
      ...(proposalLegRows.results ?? []).map((leg) => String(leg["match_id"] ?? "")),
      ...[...allPredictionRows.values()].map((row) => String(row["match_id"] ?? "")),
    ].filter(Boolean))];

    const [historicalMatches, results] = await Promise.all([
      atStage("load_historical_matches", selectByIds(db, "matches", "id", user.id, allMatchIds)),
      atStage("load_match_results", selectByIds(db, "match_results", "match_id", user.id, allMatchIds)),
    ]);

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
