import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
  type D1DatabaseBinding,
} from "../../../utils/d1-auth";
import {
  calculateCouponOdds,
  calculateCouponPotentialReturn,
  parseMoneyballCouponCreateRequest,
  D1_COUPON_MATCH_VALIDATION_COLUMNS,
} from "../../../utils/d1-coupons";
import {
  dedupeEuropeanMatches,
  hasFreshConfirmedOdds,
  hasMinimumCouponExpectedValue,
  isEligibleCouponPrediction,
  isEligibleEuropeanMatch,
  isFinishedStatus,
  isKickoffToday,
} from "../../../../src/lib/domain";
import type { Match } from "../../../../src/lib/types";

interface D1PredictionRow extends Record<string, unknown> {
  id: string;
  owner_id: string;
  match_id: string;
  model_version: string;
  market: string;
  selection: string;
  probability: number | null;
  confidence: string | null;
  verdict: string;
  rationale: string | null;
  created_at: string;
  odds: number | null;
  settlement_status: string;
  verified: number | boolean;
  data_source: string | null;
  data_coverage: Record<string, unknown> | string | null;
  stake: number;
  potential_return: number | null;
  profit_loss: number | null;
  decision_status: string | null;
  source_class: string | null;
}

interface D1MatchRow extends Record<string, unknown> {
  id: string;
  owner_id: string;
  home_team: string;
  away_team: string;
  kickoff_at: string | null;
  status: string;
  competition: string | null;
  country: string | null;
  gender: string | null;
  league: string | null;
  kickoff_date: string | null;
  source: string | null;
  external_id: string | null;
}

const PREDICTION_COLUMNS = [
  "id", "owner_id", "match_id", "model_version", "market", "selection",
  "probability", "confidence", "verdict", "rationale", "created_at",
  "group_name", "odds", "settlement_status", "verified", "note",
  "data_source", "data_coverage", "prediction_type", "pick",
  "selection_status", "rejection_reason", "result_status", "settled_at",
  "notes", "scan_run_id", "stake", "potential_return", "profit_loss",
  "decision_status", "source_class",
] as const;

function normalizePrediction(row: D1PredictionRow): D1PredictionRow {
  let coverage = row.data_coverage;
  if (typeof coverage === "string") {
    try {
      const parsed: unknown = JSON.parse(coverage);
      coverage = parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : null;
    } catch {
      coverage = null;
    }
  }
  return {
    ...row,
    data_coverage: coverage,
    verified: row.verified === true || Number(row.verified) === 1,
  };
}

function insertPredictionMirror(db: D1DatabaseBinding, prediction: D1PredictionRow) {
  const values = PREDICTION_COLUMNS.map((column) => {
    const value = prediction[column];
    if (column === "data_coverage" && value && typeof value === "object") return JSON.stringify(value);
    if (column === "verified") return value === true || Number(value) === 1 ? 1 : 0;
    return value == null ? null : value as string | number;
  });
  const sql = "INSERT OR IGNORE INTO predictions (" +
    PREDICTION_COLUMNS.join(",") + ") VALUES (" +
    PREDICTION_COLUMNS.map(() => "?").join(",") + ")";
  return db.prepare(sql).bind(...values);
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) {
    return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  }

  const env = getD1Environment(request);
  const db = env?.DB;
  const predictionsA = env?.PREDICTIONS_A;
  const predictionsB = env?.PREDICTIONS_B;
  if (!db || !predictionsA || !predictionsB) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }

  let ownerId: string | null = null;
  let requestId: string | null = null;
  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
    ownerId = user.id;

    const body = await parseJson<Record<string, unknown>>(request);
    if (!body) return jsonResponse({ ok: false, error: "INVALID_JSON_BODY" }, 400);

    let input: ReturnType<typeof parseMoneyballCouponCreateRequest>;
    try {
      input = parseMoneyballCouponCreateRequest(body);
      requestId = input.request_id;
    } catch (error) {
      return jsonResponse({
        ok: false,
        error: "INVALID_COUPON_REQUEST",
        message: error instanceof Error ? error.message : "Nieprawidłowe dane kuponu.",
      }, 400);
    }

    const existingRequest = await db.prepare(
      "SELECT coupon_ids FROM moneyball_coupon_requests WHERE owner_id = ? AND request_id = ? LIMIT 1",
    ).bind(user.id, input.request_id).first<{ coupon_ids: string }>();
    if (existingRequest) {
      let couponIds: string[] = [];
      try {
        const parsed: unknown = JSON.parse(existingRequest.coupon_ids);
        if (Array.isArray(parsed)) couponIds = parsed.filter((id): id is string => typeof id === "string");
      } catch {
        return jsonResponse({ ok: false, error: "IDEMPOTENCY_RECEIPT_INVALID" }, 503);
      }
      return jsonResponse({ ok: true, coupon_ids: couponIds, created: couponIds.length, idempotent_replay: true });
    }

    const predictionIds = input.coupons.flat();
    const placeholders = predictionIds.map(() => "?").join(",");
    const predictionSql = "SELECT " + PREDICTION_COLUMNS.join(",") +
      " FROM predictions WHERE owner_id = ? AND id IN (" + placeholders + ")";
    const [mainResult, shardAResult, shardBResult] = await Promise.all([
      db.prepare(predictionSql).bind(user.id, ...predictionIds).all<D1PredictionRow>(),
      predictionsA.prepare(predictionSql).bind(user.id, ...predictionIds).all<D1PredictionRow>(),
      predictionsB.prepare(predictionSql).bind(user.id, ...predictionIds).all<D1PredictionRow>(),
    ]);

    const predictionById = new Map<string, D1PredictionRow>();
    for (const row of [
      ...(mainResult.results ?? []),
      ...(shardAResult.results ?? []),
      ...(shardBResult.results ?? []),
    ]) {
      predictionById.set(row.id, normalizePrediction(row));
    }
    if (predictionById.size !== predictionIds.length) {
      return jsonResponse({ ok: false, error: "PREDICTION_NOT_FOUND_OR_NOT_OWNED" }, 409);
    }

    const matchIds = [...new Set(predictionIds.map((id) => predictionById.get(id)!.match_id))];
    const matchPlaceholders = matchIds.map(() => "?").join(",");
    // Coupon eligibility must use the exact same provider-aware metadata as the browser.
    // In particular, API-Football UEFA/cup fixtures are eligible even though they are not
    // domestic-league labels; dropping source here silently reclassifies them and rejects them.
    const matchSql = "SELECT " + D1_COUPON_MATCH_VALIDATION_COLUMNS.join(", ") +
      " FROM matches WHERE owner_id = ? AND id IN (" + matchPlaceholders + ")";
    const matchResult = await db.prepare(matchSql).bind(user.id, ...matchIds).all<D1MatchRow>();
    const matches = matchResult.results ?? [];
    if (matches.length !== matchIds.length) {
      return jsonResponse({ ok: false, error: "MATCH_NOT_FOUND_OR_NOT_OWNED" }, 409);
    }
    if (dedupeEuropeanMatches(matches as unknown as Match[]).length !== matches.length) {
      return jsonResponse({ ok: false, error: "DUPLICATE_EUROPEAN_MATCH" }, 409);
    }

    const matchById = new Map(matches.map((match) => [match.id, match]));
    const nowMs = Date.now();
    const usedMatchIds = new Set<string>();
    for (const predictionId of predictionIds) {
      const prediction = predictionById.get(predictionId)!;
      const match = matchById.get(prediction.match_id);
      if (!isEligibleCouponPrediction(prediction as never)) {
        return jsonResponse({ ok: false, error: "PREDICTION_NOT_ELIGIBLE", prediction_id: predictionId }, 409);
      }
      if (!hasMinimumCouponExpectedValue(prediction as never)) {
        return jsonResponse({ ok: false, error: "EXPECTED_VALUE_TOO_LOW", prediction_id: predictionId }, 409);
      }
      const kickoffMs = match?.kickoff_at ? Date.parse(match.kickoff_at) : NaN;
      const matchStatus = String(match?.status ?? "").toLowerCase();
      const matchReason = !match
        ? "MATCH_MISSING"
        : !isEligibleEuropeanMatch(match as unknown as Match)
          ? "EUROPEAN_COMPETITION_OR_TEAM_SCOPE"
          : !match.kickoff_at || !Number.isFinite(kickoffMs)
            ? "KICKOFF_MISSING_OR_INVALID"
            : !isKickoffToday(match.kickoff_at, nowMs)
              ? "NOT_TODAY_IN_BRUSSELS"
              : kickoffMs <= nowMs
                ? "KICKOFF_NOT_IN_FUTURE"
                : isFinishedStatus(match.status)
                  ? "FINISHED_OR_CANCELLED"
                  : ["live", "inplay", "1h", "2h", "ht"].includes(matchStatus)
                    ? "MATCH_ALREADY_LIVE"
                    : null;
      if (matchReason) {
        return jsonResponse({
          ok: false,
          error: "MATCH_NOT_ELIGIBLE",
          match_id: prediction.match_id,
          match_reason: matchReason,
        }, 409);
      }
      if (!hasFreshConfirmedOdds(prediction as never, nowMs)) {
        return jsonResponse({ ok: false, error: "ODDS_NOT_FRESH_OR_NOT_CONFIRMED", prediction_id: predictionId }, 409);
      }
      if (usedMatchIds.has(prediction.match_id)) {
        return jsonResponse({ ok: false, error: "MATCH_REPEATED_IN_COUPON_BATCH", match_id: prediction.match_id }, 409);
      }
      usedMatchIds.add(prediction.match_id);
    }

    const couponIds: string[] = [];
    const statements = [];
    const baseTime = Date.now();
    for (const [couponIndex, ids] of input.coupons.entries()) {
      const selected = ids.map((id) => predictionById.get(id)!);
      const odds = calculateCouponOdds(selected.map((prediction) => Number(prediction.odds)));
      const potentialReturn = calculateCouponPotentialReturn(input.options.stake, odds);
      const couponId = crypto.randomUUID();
      const couponName = input.options.namePrefix + " #" + (couponIndex + 1);
      const createdAt = new Date(baseTime + couponIndex).toISOString();
      couponIds.push(couponId);

      // Coupon legs reference predictions in the operational DB. Copy the
      // authoritative selected prediction from its A/B archive into the main
      // DB in the same transaction before creating its dependent leg.
      for (const prediction of selected) {
        statements.push(insertPredictionMirror(db, prediction));
      }

      statements.push(db.prepare(
        "INSERT INTO coupons " +
          "(id, owner_id, scan_run_id, name, coupon_type, status, target_legs, " +
          "combined_odds, stake, potential_return, created_at, notes, total_odds, " +
          "combined_probability, source_class) " +
          "VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, 'MODEL')",
      ).bind(
        couponId,
        user.id,
        input.options.scanRunId ?? null,
        couponName,
        input.options.couponType,
        input.options.targetLegs,
        odds,
        input.options.stake,
        potentialReturn,
        createdAt,
        input.options.notes ?? null,
        odds,
        selected.reduce((total, prediction) => total * (Number(prediction.probability) / 100), 1) * 100,
      ));

      for (const [legIndex, prediction] of selected.entries()) {
        statements.push(db.prepare(
          "INSERT INTO coupon_legs " +
            "(id, owner_id, coupon_id, prediction_id, leg_number, odds, status, created_at, match_id, prediction_type, pick, probability, result_status) " +
            "VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, 'pending')",
        ).bind(
          crypto.randomUUID(),
          user.id,
          couponId,
          prediction.id,
          legIndex + 1,
          Number(prediction.odds),
          createdAt,
          prediction.match_id,
          prediction.market,
          prediction.selection,
          prediction.probability,
        ));
      }

      statements.push(db.prepare(
        "INSERT INTO bankroll_transactions " +
          "(id, owner_id, transaction_type, amount, balance_after, coupon_id, occurred_at, note, type) " +
          "SELECT ?, ?, 'stake', ?, ROUND(COALESCE(" +
          " (SELECT balance_after FROM bankroll_transactions WHERE owner_id = ? AND balance_after IS NOT NULL ORDER BY occurred_at DESC, id DESC LIMIT 1)," +
          " (SELECT SUM(CASE WHEN transaction_type IN ('deposit','return') THEN ABS(amount) WHEN transaction_type = 'adjustment' THEN amount ELSE -ABS(amount) END) FROM bankroll_transactions WHERE owner_id = ?)," +
          " 0) - ?, 2), ?, ?, ?, 'stake' " +
          "WHERE EXISTS (SELECT 1 FROM coupons WHERE id = ? AND owner_id = ?)",
      ).bind(
        crypto.randomUUID(),
        user.id,
        input.options.stake,
        user.id,
        user.id,
        input.options.stake,
        couponId,
        createdAt,
        "Stawka kuponu " + couponName,
        couponId,
        user.id,
      ));
    }

    // The receipt is deliberately the last statement. If the key already
    // exists, D1 rolls back all statements above; a retry then reads the
    // first transaction's receipt and returns its original IDs.
    statements.push(db.prepare(
      "INSERT INTO moneyball_coupon_requests (owner_id, request_id, coupon_ids, created_at) VALUES (?, ?, ?, ?)",
    ).bind(user.id, input.request_id, JSON.stringify(couponIds), new Date().toISOString()));

    const results = await db.batch(statements);
    if (results.some((result) => !result.success)) {
      return jsonResponse({ ok: false, error: "COUPON_BATCH_FAILED" }, 503);
    }

    return jsonResponse({
      ok: true,
      coupon_ids: couponIds,
      created: couponIds.length,
      stake_per_coupon: input.options.stake,
      currency: "EUR",
      idempotent_replay: false,
    }, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (
      ownerId &&
      requestId &&
      /moneyball_coupon_requests.owner_id.*request_id|UNIQUE constraint failed/i.test(message)
    ) {
      const receipt = await db.prepare(
        "SELECT coupon_ids FROM moneyball_coupon_requests WHERE owner_id = ? AND request_id = ? LIMIT 1",
      ).bind(ownerId, requestId).first<{ coupon_ids: string }>().catch(() => null);
      if (receipt) {
        try {
          const parsed: unknown = JSON.parse(receipt.coupon_ids);
          const ids = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
          return jsonResponse({ ok: true, coupon_ids: ids, created: ids.length, idempotent_replay: true });
        } catch {
          return jsonResponse({ ok: false, error: "IDEMPOTENCY_RECEIPT_INVALID" }, 503);
        }
      }
    }
    return jsonResponse({
      ok: false,
      error: "COUPON_WRITE_FAILED",
      message: "Nie udało się atomowo zapisać kuponu. Żaden częściowy zapis nie został zachowany.",
    }, 503);
  }
});
