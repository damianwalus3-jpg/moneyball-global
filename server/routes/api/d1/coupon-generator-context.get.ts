import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
  type D1DatabaseBinding,
} from "../../../utils/d1-auth";
import {
  normalizeD1Coupon,
  normalizeD1CouponLeg,
  normalizeD1Match,
  normalizeD1Prediction,
} from "../../../utils/d1-coupon-page";
import {
  buildD1CouponGeneratorCouponsQuery,
  buildD1CouponGeneratorLegQueries,
  buildD1CouponGeneratorLinkedPredictionQueries,
  buildD1CouponGeneratorMatchesQuery,
  buildD1CouponGeneratorPredictionQueries,
  D1_COUPON_GENERATOR_MAX_COUPONS,
  D1_COUPON_GENERATOR_MAX_LEGS,
  D1_COUPON_GENERATOR_MAX_MATCHES,
  D1_COUPON_GENERATOR_MAX_PREDICTIONS_PER_STORE,
} from "../../../utils/d1-coupon-generator-context";
import { withD1PreflightReadRetry } from "../../../utils/d1-preflight-read-retry";
import { addCalendarDaysToDayKey, brusselsDayKey, brusselsInputToISO } from "../../../../src/lib/time";

class CouponGeneratorContextError extends Error {
  constructor(readonly stage: string, readonly code: string) {
    super(code);
  }
}

function validDayKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T12:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

async function readAtStage<T>(
  stage: string,
  operation: () => Promise<T>,
  setStage: (value: string) => void,
): Promise<T> {
  setStage(stage);
  try {
    return await withD1PreflightReadRetry(operation);
  } catch (error) {
    console.error("[coupon-generator-context] read failed", {
      stage,
      error_name: error instanceof Error ? error.name : "UNKNOWN",
      error_code: error instanceof Error && "code" in error ? String((error as Error & { code?: unknown }).code ?? "").slice(0, 80) : "",
    });
    throw new CouponGeneratorContextError(stage, "D1_READ_FAILED");
  }
}

async function readPredictions(
  db: D1DatabaseBinding,
  ownerId: string,
  matchIds: string[],
  stage: string,
  setStage: (value: string) => void,
): Promise<Record<string, unknown>[]> {
  const output: Record<string, unknown>[] = [];
  const queries = buildD1CouponGeneratorPredictionQueries(ownerId, matchIds);
  for (const query of queries) {
    const page = await readAtStage(stage, () =>
      db.prepare(query.sql).bind(...query.bindings).all<Record<string, unknown>>(),
    setStage);
    output.push(...(page.results ?? []));
    if (output.length > D1_COUPON_GENERATOR_MAX_PREDICTIONS_PER_STORE) {
      throw new CouponGeneratorContextError(stage, "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
    }
  }
  return output;
}

async function readCouponLegs(
  db: D1DatabaseBinding,
  ownerId: string,
  couponIds: string[],
  setStage: (value: string) => void,
): Promise<Record<string, unknown>[]> {
  const output: Record<string, unknown>[] = [];
  for (const query of buildD1CouponGeneratorLegQueries(ownerId, couponIds)) {
    const page = await readAtStage("load_relevant_coupon_legs", () =>
      db.prepare(query.sql).bind(...query.bindings).all<Record<string, unknown>>(),
    setStage);
    output.push(...(page.results ?? []));
    if (output.length > D1_COUPON_GENERATOR_MAX_LEGS) {
      throw new CouponGeneratorContextError("load_relevant_coupon_legs", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
    }
  }
  return output;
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

  let stage = "session_lookup";
  const setStage = (value: string) => { stage = value; };

  try {
    const user = await readAtStage("session_lookup", () => getSessionUser(db, request), setStage);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const url = new URL(request.url);
    const targetDay = url.searchParams.get("date") ?? brusselsDayKey(new Date());
    const scope = url.searchParams.get("scope") ?? "europe";
    if (!validDayKey(targetDay)) {
      return jsonResponse({ ok: false, error: "INVALID_DATE" }, 400);
    }
    if (scope !== "europe" && scope !== "global") {
      return jsonResponse({ ok: false, error: "INVALID_SCAN_SCOPE" }, 400);
    }

    const nextDay = addCalendarDaysToDayKey(targetDay, 1);
    const dayAfterNext = addCalendarDaysToDayKey(targetDay, 2);
    const from = brusselsInputToISO(targetDay + "T00:00");
    const to = brusselsInputToISO(dayAfterNext + "T00:00");
    if (!from || !to) {
      return jsonResponse({ ok: false, error: "BRUSSELS_DAY_RANGE_INVALID" }, 400);
    }

    // Only the current target window is needed for candidate ranking.
    // The full page endpoint remains responsible for complete historical coupon display.
    const matchQuery = buildD1CouponGeneratorMatchesQuery(user.id, from, to, targetDay, nextDay);
    const matchPage = await readAtStage("load_target_matches", () =>
      db.prepare(matchQuery.sql).bind(...matchQuery.bindings).all<Record<string, unknown>>(),
    setStage);
    const matchRows = matchPage.results ?? [];
    if (matchRows.length > D1_COUPON_GENERATOR_MAX_MATCHES) {
      throw new CouponGeneratorContextError("load_target_matches", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
    }
    const matches = matchRows.map(normalizeD1Match);
    const matchIds = [...new Set(matches.map((row) => row.id).filter(Boolean))];

    // Active coupons protect fixtures already in use; the target-day window
    // also includes same-day settled coupons and tomorrow rows tagged with the target date.
    const couponQuery = buildD1CouponGeneratorCouponsQuery(user.id, from, to, targetDay);
    const couponPage = await readAtStage("load_active_and_target_day_coupons", () =>
      db.prepare(couponQuery.sql).bind(...couponQuery.bindings).all<Record<string, unknown>>(),
    setStage);
    const couponRows = couponPage.results ?? [];
    if (couponRows.length > D1_COUPON_GENERATOR_MAX_COUPONS) {
      throw new CouponGeneratorContextError("load_active_and_target_day_coupons", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
    }

    const couponIds = [...new Set(couponRows.map((row) => String(row["id"] ?? "")).filter(Boolean))];
    const legs = await readCouponLegs(db, user.id, couponIds, setStage);

    // Query only pending predictions for fixtures in this two-day candidate window.
    // Each store uses its owner/match index; the two prediction shards are independent.
    const [mainPredictions, shardAPredictions, shardBPredictions] = await Promise.all([
      readPredictions(db, user.id, matchIds, "load_pending_predictions_main", setStage),
      readPredictions(predictionsA, user.id, matchIds, "load_pending_predictions_shard_a", setStage),
      readPredictions(predictionsB, user.id, matchIds, "load_pending_predictions_shard_b", setStage),
    ]);

    // Legacy legs without a canonical match_id keep the same main-store fallback
    // as the full coupon page, but only for the small set of relevant coupon legs.
    const missingLinkedPredictionIds = legs
      .filter((leg) => !String(leg["match_id"] ?? "").trim())
      .map((leg) => String(leg["prediction_id"] ?? ""))
      .filter(Boolean);
    const linkedPredictions: Record<string, unknown>[] = [];
    for (const query of buildD1CouponGeneratorLinkedPredictionQueries(user.id, missingLinkedPredictionIds)) {
      const linkedPage = await readAtStage("load_legacy_linked_predictions", () =>
        db.prepare(query.sql).bind(...query.bindings).all<Record<string, unknown>>(),
      setStage);
      linkedPredictions.push(...(linkedPage.results ?? []));
      if (linkedPredictions.length > D1_COUPON_GENERATOR_MAX_LEGS) {
        throw new CouponGeneratorContextError("load_legacy_linked_predictions", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
      }
    }

    const predictionsById = new Map<string, ReturnType<typeof normalizeD1Prediction>>();
    for (const row of [
      ...linkedPredictions,
      ...mainPredictions,
      ...shardAPredictions,
      ...shardBPredictions,
    ]) {
      const prediction = normalizeD1Prediction(row);
      predictionsById.set(prediction.id, prediction);
    }
    const normalizedCoupons = couponRows.map(normalizeD1Coupon);
    const normalizedLegs = legs.map((row) => {
      const predictionId = String(row["prediction_id"] ?? "");
      return normalizeD1CouponLeg(row, predictionsById.get(predictionId));
    });

    console.info("[coupon-generator-context] loaded bounded context", {
      scope,
      target_day: targetDay,
      matches: matches.length,
      predictions: predictionsById.size,
      coupons: normalizedCoupons.length,
      legs: normalizedLegs.length,
      linked_prediction_fallbacks: linkedPredictions.length,
    });

    return jsonResponse({
      ok: true,
      day: targetDay,
      scope,
      data: {
        matches,
        predictions: [...predictionsById.values()],
        coupons: normalizedCoupons,
        legs: normalizedLegs,
      },
    });
  } catch (error) {
    const failure = error instanceof CouponGeneratorContextError ? error : null;
    const diagnosticStage = failure?.stage ?? stage;
    const diagnosticCode = failure?.code ?? "COUPON_GENERATOR_CONTEXT_FAILED";
    console.error("[coupon-generator-context] request failed", {
      stage: diagnosticStage,
      code: diagnosticCode,
      error_name: error instanceof Error ? error.name : "UNKNOWN",
    });
    return jsonResponse({
      ok: false,
      error: diagnosticCode,
      diagnostic_stage: diagnosticStage,
    }, 503);
  }
});
