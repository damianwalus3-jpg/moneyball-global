import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
  type D1DatabaseBinding,
} from "../../../utils/d1-auth";
import { attachD1CouponLedgerAggregates, buildD1CouponPageData, type D1CouponLedgerAggregate } from "../../../utils/d1-coupon-page";
import { buildD1CouponLedgerQueries } from "../../../utils/d1-coupon-ledger";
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
  D1_COUPON_GENERATOR_MATCH_PAGE_SIZE,
  D1_COUPON_GENERATOR_PREDICTION_MATCH_ID_CHUNK_SIZE,
  shouldLoadTargetMatchContext,
} from "../../../utils/d1-coupon-generator-context";
import { withD1PreflightReadRetry } from "../../../utils/d1-preflight-read-retry";
import { addCalendarDaysToDayKey, brusselsDayKey, brusselsInputToISO } from "../../../../src/lib/time";
import { ACTIVE_MODEL_VERSION } from "../../../../src/lib/domain";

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
  maxRows = D1_COUPON_GENERATOR_MAX_PREDICTIONS_PER_STORE,
): Promise<Record<string, unknown>[]> {
  const output: Record<string, unknown>[] = [];
  const uniqueMatchIds = [...new Set(matchIds.filter(Boolean))];
  for (let offset = 0; offset < uniqueMatchIds.length; offset += D1_COUPON_GENERATOR_PREDICTION_MATCH_ID_CHUNK_SIZE) {
    const remaining = maxRows - output.length;
    const [query] = buildD1CouponGeneratorPredictionQueries(
      ownerId,
      uniqueMatchIds.slice(offset, offset + D1_COUPON_GENERATOR_PREDICTION_MATCH_ID_CHUNK_SIZE),
      ACTIVE_MODEL_VERSION,
      remaining + 1,
    );
    if (!query) continue;
    const page = await readAtStage(stage, () =>
      db.prepare(query.sql).bind(...query.bindings).all<Record<string, unknown>>(),
    setStage);
    output.push(...(page.results ?? []));
    if (output.length > maxRows) {
      throw new CouponGeneratorContextError(stage, "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
    }
  }
  return output;
}

async function readCouponLedger(
  db: D1DatabaseBinding,
  ownerId: string,
  couponIds: string[],
  setStage: (value: string) => void,
): Promise<D1CouponLedgerAggregate[]> {
  const output: D1CouponLedgerAggregate[] = [];
  for (const query of buildD1CouponLedgerQueries(ownerId, couponIds)) {
    const page = await readAtStage("load_coupon_page_ledger", () =>
      db.prepare(query.sql).bind(...query.bindings).all<D1CouponLedgerAggregate>(),
    setStage);
    output.push(...(page.results ?? []));
    if (output.length > D1_COUPON_GENERATOR_MAX_COUPONS) {
      throw new CouponGeneratorContextError("load_coupon_page_ledger", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
    }
  }
  return output;
}

async function readMatchResults(
  db: D1DatabaseBinding,
  ownerId: string,
  matchIds: string[],
  setStage: (value: string) => void,
): Promise<Record<string, unknown>[]> {
  const output: Record<string, unknown>[] = [];
  const uniqueIds = [...new Set(matchIds.filter(Boolean))];
  for (let offset = 0; offset < uniqueIds.length; offset += 99) {
    const chunk = uniqueIds.slice(offset, offset + 99);
    const placeholders = chunk.map(() => "?").join(",");
    const page = await readAtStage("load_coupon_page_results", () =>
      db.prepare(
        "SELECT * FROM match_results WHERE owner_id = ? AND match_id IN (" + placeholders + ")",
      ).bind(ownerId, ...chunk).all<Record<string, unknown>>(),
    setStage);
    output.push(...(page.results ?? []));
    if (output.length > D1_COUPON_GENERATOR_MAX_MATCHES + D1_COUPON_GENERATOR_MAX_LEGS) {
      throw new CouponGeneratorContextError("load_coupon_page_results", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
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

  const url = new URL(request.url);
  const pageView = url.searchParams.get("view") === "page";
  const loadTargetMatchContext = shouldLoadTargetMatchContext(pageView ? "page" : "generator");
  const env = getD1Environment(request);
  const db = env?.DB;
  const predictionsA = env?.PREDICTIONS_A;
  const predictionsB = env?.PREDICTIONS_B;
  if (!db || (loadTargetMatchContext && (!predictionsA || !predictionsB))) {
    return jsonResponse({ ok: false, error: loadTargetMatchContext ? "D1_SHARD_BINDING_UNAVAILABLE" : "D1_BINDING_UNAVAILABLE" }, 503);
  }

  let stage = "session_lookup";
  const setStage = (value: string) => { stage = value; };

  try {
    const user = await readAtStage("session_lookup", () => getSessionUser(db, request), setStage);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const targetDay = url.searchParams.get("date") ?? brusselsDayKey(new Date());
    if (!validDayKey(targetDay)) {
      return jsonResponse({ ok: false, error: "INVALID_DATE" }, 400);
    }

    const nextDay = addCalendarDaysToDayKey(targetDay, 1);
    const dayAfterNext = addCalendarDaysToDayKey(targetDay, 2);
    const from = brusselsInputToISO(targetDay + "T00:00");
    const to = brusselsInputToISO(dayAfterNext + "T00:00");
    if (!from || !to) {
      return jsonResponse({ ok: false, error: "BRUSSELS_DAY_RANGE_INVALID" }, 400);
    }

    // Generator mode reads target fixtures in small, stable pages. Coupon
    // history mode reconstructs the display only from saved coupon-leg links.
    const historyDate = pageView ? url.searchParams.get("history_date") : null;
    const historyFromKey = pageView ? url.searchParams.get("history_from") : null;
    if (historyDate && historyFromKey) {
      return jsonResponse({ ok: false, error: "HISTORY_FILTERS_ARE_MUTUALLY_EXCLUSIVE" }, 400);
    }

    const rawOffset = pageView ? 0 : Number(url.searchParams.get("match_offset") ?? "0");
    if (!Number.isSafeInteger(rawOffset) || rawOffset < 0 ||
        rawOffset > D1_COUPON_GENERATOR_MAX_MATCHES ||
        (!pageView && rawOffset % D1_COUPON_GENERATOR_MATCH_PAGE_SIZE !== 0)) {
      return jsonResponse({ ok: false, error: "INVALID_MATCH_PAGE_OFFSET" }, 400);
    }
    const matchOffset = rawOffset;
    const matchLimit = D1_COUPON_GENERATOR_MATCH_PAGE_SIZE + 1;
    // The coupon history screen does not need today's complete fixture list.
    // Its rows are reconstructed from each saved coupon leg's match_id below.
    // Skipping this scan prevents 500 current fixtures from triggering a
    // separate all-predictions read across three D1 databases.
    const rawMatchRows = loadTargetMatchContext
      ? (await (async () => {
          const matchQuery = buildD1CouponGeneratorMatchesQuery(
            user.id, from, to, targetDay, nextDay, matchLimit, matchOffset,
          );
          const matchPage = await readAtStage("load_target_matches", () =>
            db.prepare(matchQuery.sql).bind(...matchQuery.bindings).all<Record<string, unknown>>(),
          setStage);
          return matchPage.results ?? [];
        })())
      : [];
    if ((pageView && rawMatchRows.length > D1_COUPON_GENERATOR_MAX_MATCHES) ||
        (!pageView && matchOffset + rawMatchRows.length > D1_COUPON_GENERATOR_MAX_MATCHES)) {
      throw new CouponGeneratorContextError("load_target_matches", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
    }
    const hasMoreMatches = !pageView && rawMatchRows.length > D1_COUPON_GENERATOR_MATCH_PAGE_SIZE;
    const matchRows = hasMoreMatches
      ? rawMatchRows.slice(0, D1_COUPON_GENERATOR_MATCH_PAGE_SIZE)
      : rawMatchRows;
    const matchIds = [...new Set(matchRows.map((row) => String(row["id"] ?? "")).filter(Boolean))];

    let couponRows: Record<string, unknown>[] = [];
    let couponIds: string[] = [];
    let legs: Record<string, unknown>[] = [];
    let linkedPredictions: Record<string, unknown>[] = [];
    let historyMatchIds = [...matchIds];
    let historicalMatches: Record<string, unknown>[] = [];
    if (pageView || matchOffset === 0) {
      if (historyFromKey) {
        if (!validDayKey(historyFromKey)) {
          return jsonResponse({ ok: false, error: "INVALID_HISTORY_START_DATE" }, 400);
        }
        const historyStartISO = brusselsInputToISO(historyFromKey + "T00:00");
        if (!historyStartISO) {
          return jsonResponse({ ok: false, error: "BRUSSELS_HISTORY_START_INVALID" }, 400);
        }
        const historyPage = await readAtStage("load_bounded_coupon_history", () =>
          db.prepare(
            "SELECT * FROM coupons WHERE owner_id = ? AND (" +
              "created_at >= ? OR status IN ('pending','open','in_play')" +
            ") ORDER BY created_at DESC, id DESC LIMIT " + (D1_COUPON_GENERATOR_MAX_COUPONS + 1),
          ).bind(user.id, historyStartISO).all<Record<string, unknown>>(),
        setStage);
        couponRows = historyPage.results ?? [];
        if (couponRows.length > D1_COUPON_GENERATOR_MAX_COUPONS) {
          throw new CouponGeneratorContextError("load_bounded_coupon_history", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
        }
      } else {
        // Active coupons protect fixtures already in use; the target-day window
        // also includes same-day settled coupons and tomorrow rows tagged with the target date.
        const couponQuery = buildD1CouponGeneratorCouponsQuery(user.id, from, to, targetDay);
        const couponPage = await readAtStage("load_active_and_target_day_coupons", () =>
          db.prepare(couponQuery.sql).bind(...couponQuery.bindings).all<Record<string, unknown>>(),
        setStage);
        couponRows = couponPage.results ?? [];
        if (couponRows.length > D1_COUPON_GENERATOR_MAX_COUPONS) {
          throw new CouponGeneratorContextError("load_active_and_target_day_coupons", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
        }

        if (historyDate && historyDate !== targetDay) {
          if (!validDayKey(historyDate)) {
            return jsonResponse({ ok: false, error: "INVALID_HISTORY_DATE" }, 400);
          }
          const historyNextDay = addCalendarDaysToDayKey(historyDate, 1);
          const historyStartISO = brusselsInputToISO(historyDate + "T00:00");
          const historyEndISO = brusselsInputToISO(historyNextDay + "T00:00");
          if (!historyStartISO || !historyEndISO) {
            return jsonResponse({ ok: false, error: "BRUSSELS_HISTORY_DAY_RANGE_INVALID" }, 400);
          }
          const historyPage = await readAtStage("load_selected_history_day_coupons", () =>
            db.prepare(
              "SELECT * FROM coupons WHERE owner_id = ? AND (" +
                "(created_at >= ? AND created_at < ?) OR instr(COALESCE(notes, ''), ?) > 0" +
              ") ORDER BY created_at DESC, id DESC LIMIT " + (D1_COUPON_GENERATOR_MAX_COUPONS + 1),
            ).bind(user.id, historyStartISO, historyEndISO, "COUPON_TARGET_DATE_V1:" + historyDate)
              .all<Record<string, unknown>>(),
          setStage);
          const couponsById = new Map<string, Record<string, unknown>>();
          for (const row of [...couponRows, ...(historyPage.results ?? [])]) {
            couponsById.set(String(row["id"] ?? ""), row);
          }
          couponRows = [...couponsById.values()];
          if (couponRows.length > D1_COUPON_GENERATOR_MAX_COUPONS) {
            throw new CouponGeneratorContextError("load_selected_history_day_coupons", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
          }
        }
      }

      couponIds = [...new Set(couponRows.map((row) => String(row["id"] ?? "")).filter(Boolean))];
      legs = await readCouponLegs(db, user.id, couponIds, setStage);

      // The full page also enriches coupon legs from their original prediction
      // and validates every linked fixture against the European match policy.
      // Keep that behavior, but only for the bounded coupon/leg IDs above.
      const linkedPredictionIds = [...new Set(legs.map((row) => String(row["prediction_id"] ?? "")).filter(Boolean))];
      linkedPredictions = [];
      for (const query of buildD1CouponGeneratorLinkedPredictionQueries(user.id, linkedPredictionIds)) {
        const linkedPage = await readAtStage("load_linked_coupon_predictions", () =>
          db.prepare(query.sql).bind(...query.bindings).all<Record<string, unknown>>(),
        setStage);
        linkedPredictions.push(...(linkedPage.results ?? []));
        if (linkedPredictions.length > D1_COUPON_GENERATOR_MAX_LEGS) {
          throw new CouponGeneratorContextError("load_linked_coupon_predictions", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
        }
      }

      historyMatchIds = [...new Set([
        ...matchIds,
        ...legs.map((row) => String(row["match_id"] ?? "")),
        ...linkedPredictions.map((row) => String(row["match_id"] ?? "")),
      ].filter(Boolean))];
      historicalMatches = [];
      for (let offset = 0; offset < historyMatchIds.length; offset += 99) {
        const chunk = historyMatchIds.slice(offset, offset + 99);
        const placeholders = chunk.map(() => "?").join(",");
        const result = await readAtStage("load_linked_coupon_matches", () =>
          db.prepare(
            "SELECT * FROM matches WHERE owner_id = ? AND id IN (" + placeholders + ")",
          ).bind(user.id, ...chunk).all<Record<string, unknown>>(),
        setStage);
        historicalMatches.push(...(result.results ?? []));
        if (historicalMatches.length > D1_COUPON_GENERATOR_MAX_LEGS + D1_COUPON_GENERATOR_MAX_MATCHES) {
          throw new CouponGeneratorContextError("load_linked_coupon_matches", "COUPON_GENERATOR_CONTEXT_TOO_LARGE");
        }
      }

      // The full page sent every model version to the browser. The browser then
      // retained only ACTIVE_MODEL_VERSION, MANUAL* and MONEYBALL D1 POISSON*
      // (excluding GLOBAL_BETA) for EUROPA. Apply that exact model-version gate
      // in SQL to avoid reading irrelevant legacy predictions, while preserving
      // every settlement status needed by market benchmark construction.
    }

    // Saved coupon legs already carry their immutable probability, market,
    // selection, odds and match_id. The history page needs only those snapshots
    // plus the linked fixture/result rows; loading all today's predictions
    // (up to 10,000 rows from each shard) was unnecessary and could terminate
    // this Worker. Generator mode still loads candidate predictions normally.
    const mainPredictions = loadTargetMatchContext
      ? await readPredictions(db, user.id, matchIds, "load_match_predictions_main", setStage)
      : [];
    const shardAPredictions = loadTargetMatchContext && predictionsA
      ? await readPredictions(predictionsA, user.id, matchIds, "load_match_predictions_shard_a", setStage)
      : [];
    const shardBPredictions = loadTargetMatchContext && predictionsB
      ? await readPredictions(predictionsB, user.id, matchIds, "load_match_predictions_shard_b", setStage)
      : [];

    const pageResults = pageView
      ? await readMatchResults(db, user.id, historyMatchIds, setStage)
      : [];
    const ledgerRows = pageView
      ? await readCouponLedger(db, user.id, couponIds, setStage)
      : [];
    const page = buildD1CouponPageData({
      todayMatches: matchRows,
      historicalMatches,
      linkedPredictions,
      todayPredictions: [...mainPredictions, ...shardAPredictions, ...shardBPredictions],
      coupons: couponRows,
      legs,
      results: pageResults,
    });
    const pageCoupons = pageView
      ? attachD1CouponLedgerAggregates(
          page.coupons as unknown as Record<string, unknown>[],
          ledgerRows,
        )
      : page.coupons;

    console.info("[coupon-generator-context] loaded bounded context", {
      scope: "europe",
      target_day: targetDay,
      matches: page.matches.length,
      predictions: page.predictions.length,
      coupons: page.coupons.length,
      legs: page.legs.length,
      linked_predictions: linkedPredictions.length,
      linked_history_matches: historicalMatches.length,
      match_offset: matchOffset,
      has_more_matches: hasMoreMatches,
      prediction_rows_per_store: [mainPredictions.length, shardAPredictions.length, shardBPredictions.length],
      target_match_context_loaded: loadTargetMatchContext,
    });

    return jsonResponse({
      ok: true,
      day: targetDay,
      scope: "europe",
      view: pageView ? "page" : "generator",
      has_more_matches: hasMoreMatches,
      next_match_offset: hasMoreMatches ? matchOffset + matchRows.length : null,
      data: {
        matches: page.matches,
        predictions: page.predictions,
        coupons: pageCoupons,
        legs: page.legs,
        results: page.results,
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
