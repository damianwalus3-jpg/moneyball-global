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
  buildCouponLegOddsSnapshot,
  calculateCouponOdds,
  calculateCouponPotentialReturn,
  parseMoneyballCouponCreateRequest,
  D1_COUPON_MATCH_VALIDATION_COLUMNS,
} from "../../../utils/d1-coupons";
import {
  dailyCouponPackageRequestId,
  europeanFixtureKey,
  europeanFixtureMarketSelectionKey,
  hasFreshConfirmedOdds,
  hasMinimumCouponExpectedValue,
  hasMinimumMainSingleOdds,
  hasMinimumJackpotLegProbability,
  JACKPOT_MIN_EXPECTED_VALUE,
  isEligibleCouponPredictionForFreshQuote,
  isEligibleEuropeanMatch,
  isFinishedStatus,
} from "../../../../src/lib/domain";
import type { Match } from "../../../../src/lib/types";
import { addCalendarDaysToDayKey, brusselsDayKey, brusselsInputToISO, isFutureBrusselsKickoffWithinDays } from "../../../../src/lib/time";
import { getCouponEffectiveBrusselsDay } from "../../../../src/lib/coupon-date-filter";
import {
  isFreshConfirmedManualQuote,
  isFreshConfirmedProviderQuote,
} from "../../../../supabase/functions/_shared/provider-odds-validation";
import {
  isConfirmedPrematchManualQuoteForKickoff,
  isConfirmedPrematchProviderQuoteForKickoff,
} from "../../../../supabase/functions/_shared/coupon-quote-freshness";
import { isEligibleApiFootballGlobalTargetCompetition } from "../../../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../../../supabase/functions/_shared/team-normalization";
import { selectFreshDecisionQuoteForCoupon } from "../../../utils/d1-current-coupon-odds";
import { isOddsPapiStoredQuoteMappingValid } from "../../../utils/d1-oddspapi";
import { calibrateCouponLegProbability, type CouponProbabilityDecision } from "../../../../src/lib/coupon-market-calibration";
import { loadD1CouponMarketCalibrationProfiles } from "../../../utils/d1-coupon-market-calibration";
import {
  readD1GlobalGeneratorReadiness,
  reserveD1GlobalG6BootstrapLock,
  completeD1GlobalG6BootstrapLock,
  releaseD1GlobalG6BootstrapLock,
} from "../../../utils/d1-global-generator-readiness";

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
  rejection_reason: string | null;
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

function isGlobalCouponPrediction(prediction: D1PredictionRow): boolean {
  const coverage = prediction.data_coverage && typeof prediction.data_coverage === "object"
    ? prediction.data_coverage as Record<string, unknown> : {};
  return prediction.model_version.toUpperCase().includes("GLOBAL_BETA") &&
    (coverage["global_analysis_only"] === true || String(coverage["global_analysis_only"] ?? "").toLowerCase() === "true") &&
    String(coverage["fixture_scope"] ?? "").toLowerCase() === "global" &&
    String(prediction.decision_status ?? "").toUpperCase() === "ANALYSIS_ONLY";
}

function isEligibleGlobalCouponMatch(match: D1MatchRow): boolean {
  return Boolean(match.country && match.competition) &&
    (isEligibleApiFootballGlobalTargetCompetition(match.country, match.competition, "League") ||
      isEligibleApiFootballGlobalTargetCompetition(match.country, match.competition, "Cup")) &&
    ["men", "male", "m", "mens", "men senior"].includes(String(match.gender ?? "").trim().toLowerCase()) &&
    !isWomensTeam(match.home_team) && !isWomensTeam(match.away_team) &&
    !isExcludedSeniorTeam(match.home_team) && !isExcludedSeniorTeam(match.away_team);
}

function scopedFixtureKey(match: Match, scope: "europe" | "global"): string {
  return (scope === "global" ? "GLOBAL|" : "EUROPE|") + europeanFixtureKey(match);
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

interface AcceptedCouponQuote {
  odds: number;
  provider: string;
  bookmaker: string;
  capturedAt: string;
  providerPolledAt: string | null;
  priceTimestamp: string | null;
  sourceUrl: string | null;
  phase: string;
  suspended: boolean;
  quoteId: string;
  decidedAt: string;
  sourceQuoteId?: string | null;
  recordKind?: "BASELINE_CACHE" | "LIVE_OBSERVATION" | null;
  observationId?: string | null;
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
  let globalBootstrapLockRequestId: string | null = null;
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

    if (input.options.couponType === "JACKPOT" && input.coupons.some((coupon) => coupon.length !== 3)) {
      return jsonResponse({
        ok: false,
        error: "JACKPOT_EXACTLY_THREE_LEGS_REQUIRED",
        message: "JACKPOT PRIME wymaga dokładnie trzech różnych zdarzeń. Nie można dodawać kolejnych nóg, aby wymusić AKO.",
      }, 409);
    }

    const todayKey = brusselsDayKey(new Date());
    const tomorrowKey = addCalendarDaysToDayKey(todayKey, 1);
    const targetDateKey = input.options.targetDate ?? todayKey;
    if (input.options.scanScope === "global" && targetDateKey !== todayKey) {
      return jsonResponse({ ok: false, error: "GLOBAL_TARGET_DATE_NOT_SUPPORTED" }, 400);
    }
    if (input.options.scanScope === "europe" && targetDateKey !== todayKey && targetDateKey !== tomorrowKey) {
      return jsonResponse({ ok: false, error: "COUPON_TARGET_DATE_OUT_OF_RANGE" }, 400);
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

    if (input.options.scanScope === "global") {
      const readiness = await readD1GlobalGeneratorReadiness(db, env.ODDS, user.id);
      if (input.options.bootstrapG6 === true) {
        if (input.options.couponType !== "MAIN" || input.options.targetLegs !== 1 ||
            input.coupons.length !== 1 || input.coupons[0]?.length !== 1) {
          return jsonResponse({
            ok: false,
            error: "GLOBAL_G6_BOOTSTRAP_SHAPE_INVALID",
            message: "Kupon kontrolny G6 może zawierać tylko jeden typ MAIN z jednym zdarzeniem.",
          }, 409);
        }
        if (!readiness.bootstrap_ready) {
          return jsonResponse({
            ok: false,
            error: "GLOBAL_G6_BOOTSTRAP_NOT_READY",
            message: "Kupon kontrolny pozostaje zablokowany. Najpierw wymagane są G3 PASS i G4 PASS oraz pusty, zgodny finansowo stan G6.",
            readiness: {
              status: readiness.status,
              reasons: readiness.reasons,
              g3_gate: readiness.g3.gate,
              g4_gate: readiness.g4.gate,
              g6_gate: readiness.g6.gate,
            },
          }, 409);
        }
      } else if (!readiness.generator_ready) {
        return jsonResponse({
          ok: false,
          error: "GLOBAL_GENERATOR_GATES_CLOSED",
          message: "Zwykły generator GLOBAL pozostaje zablokowany do czasu G3 PASS, G4 PASS i G6 PASS.",
          readiness: {
            status: readiness.status,
            reasons: readiness.reasons,
            g3_gate: readiness.g3.gate,
            g4_gate: readiness.g4.gate,
            g6_gate: readiness.g6.gate,
          },
        }, 409);
      }
    }

    if (input.options.couponType === "TADZIA") {
      const tadziaDayKey = targetDateKey;
      const requiredRequestId = dailyCouponPackageRequestId(tadziaDayKey, "TADZIA", input.options.outcomeOnly === true ? 97 : 0, input.options.scanScope);
      if (input.request_id !== requiredRequestId) {
        return jsonResponse({ ok: false, error: "TADZIA_DAILY_IDEMPOTENCY_REQUIRED" }, 409);
      }
      const existingTadzia = await db.prepare(
        "SELECT created_at, notes FROM coupons WHERE owner_id = ? AND UPPER(TRIM(COALESCE(coupon_type, ''))) = 'TADZIA'",
      ).bind(user.id).all<{ created_at: string; notes: string | null }>();
      if ((existingTadzia.results ?? []).some((row) =>
        getCouponEffectiveBrusselsDay({ created_at: row.created_at, notes: row.notes }) === tadziaDayKey &&
        (String(row.notes ?? "").includes("GLOBAL_COUPON_SCOPE_V1") === (input.options.scanScope === "global"))
      )) {
        return jsonResponse({
          ok: false,
          error: "TADZIA_DAILY_LIMIT_REACHED",
          message: "Kupony Tadzia: limit jednego kuponu na dzień czasu belgijskiego został już wykorzystany.",
        }, 409);
      }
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
    const predictionScopes = [...predictionById.values()].map(isGlobalCouponPrediction);
    if (predictionScopes.some(isGlobal => isGlobal !== (input.options.scanScope === "global"))) {
      return jsonResponse({ ok: false, error: "COUPON_SCOPE_MISMATCH", message: "Nie można mieszać prognoz EUROPA i GLOBAL w jednym żądaniu kuponowym." }, 409);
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
    const nowMs = Date.now();
    if (input.options.scanScope === "global") {
      const matchById = new Map(matches.map(match => [match.id, match]));
      const invalidBlendPrediction = [...predictionById.values()].some(prediction => {
        const coverage = prediction.data_coverage && typeof prediction.data_coverage === "object"
          ? prediction.data_coverage as Record<string, unknown> : {};
        const blend = coverage["global_g3_market_blend"] && typeof coverage["global_g3_market_blend"] === "object" &&
          !Array.isArray(coverage["global_g3_market_blend"])
          ? coverage["global_g3_market_blend"] as Record<string, unknown> : {};
        const match = matchById.get(prediction.match_id);
        const captureMs = Date.parse(String(blend["captured_at"] ?? ""));
        const kickoffMs = Date.parse(String(match?.kickoff_at ?? ""));
        const bookmakerKeys = Array.isArray(blend["bookmaker_keys"])
          ? [...new Set(blend["bookmaker_keys"].filter((value): value is string => typeof value === "string" && value.trim()).map(value => value.trim()))]
          : [];
        return !prediction.model_version.toUpperCase().includes("GLOBAL_BETA") ||
          !prediction.model_version.toUpperCase().includes("G3_MARKET_80") ||
          !["1X2", "DOUBLE_CHANCE"].includes(String(prediction.market ?? "").trim().toUpperCase()) ||
          blend["status"] !== "APPLIED" ||
          blend["applied_to_pick"] !== true ||
          Number(blend["weight"]) !== 0.8 ||
          Number(blend["bookmaker_count"]) < 2 ||
          bookmakerKeys.length < 2 ||
          !Number.isFinite(captureMs) ||
          captureMs > nowMs ||
          nowMs - captureMs > 6 * 60 * 60 * 1000 ||
          !Number.isFinite(kickoffMs) ||
          captureMs >= kickoffMs ||
          nowMs >= kickoffMs;
      });
      if (invalidBlendPrediction) {
        return jsonResponse({
          ok: false,
          error: "GLOBAL_G3_MARKET_BLEND_REQUIRED",
          message: "Kupon GLOBAL wymaga prognozy G3 z aktywnym blendem 80% i świeżym, kompletnym konsensusem 1X2 co najmniej dwóch tych samych bukmacherów. Prognozy Poisson bez takiego konsensusu pozostają tylko analityczne.",
        }, 409);
      }
    }
    const outcomeOnly = input.options.outcomeOnly === true;
    if (outcomeOnly && (input.options.scanScope !== "europe" || input.options.bootstrapG6 === true)) {
      return jsonResponse({ ok: false, error: "OUTCOME_ONLY_EUROPA_SCOPE_REQUIRED" }, 400);
    }
    const minimumExpectedValue = outcomeOnly ? 0 : input.options.couponType === "TADZIA" ? 0.05 : input.options.couponType === "JACKPOT" ? JACKPOT_MIN_EXPECTED_VALUE : 0.03;

    // Shared, owner-scoped, prior-only profile; the same data drives client ranking
    // and is independently recomputed here before any coupon can be written.
    const couponMarketCalibration = await loadD1CouponMarketCalibrationProfiles(
      db,
      predictionsA,
      predictionsB,
      user.id,
      nowMs,
      input.options.scanScope,
    );
    // MAIN, MEGA, JACKPOT and TADZIA are written in separate requests. Check against
    // previously saved active coupons and all same-day automatic coupon legs.
    const priorLegRows = await db.prepare(
      "SELECT m.*, l.prediction_id AS prior_prediction_id, l.prediction_type AS prior_prediction_type, l.pick AS prior_pick, " +
        "c.name AS linked_coupon_name, c.notes AS linked_coupon_notes, c.status AS linked_coupon_status, c.created_at AS linked_coupon_created_at " +
        "FROM matches m " +
        "JOIN coupon_legs l ON l.match_id = m.id AND l.owner_id = m.owner_id " +
        "JOIN coupons c ON c.id = l.coupon_id AND c.owner_id = l.owner_id " +
        "WHERE m.owner_id = ? AND m.kickoff_date = ? " +
        "AND (c.status IN ('pending','open','in_play') OR " +
          "(c.name LIKE 'MONEYBALL AUTO %' AND (" +
            "c.notes LIKE ? OR (c.created_at >= ? AND c.created_at < ?)" +
          ")))",
    ).bind(
      user.id,
      targetDateKey,
      `%COUPON_TARGET_DATE_V1:${targetDateKey}%`,
      brusselsInputToISO(targetDateKey + "T00:00"),
      brusselsInputToISO(addCalendarDaysToDayKey(targetDateKey, 1) + "T00:00"),
    ).all<Record<string, unknown>>();
    const priorMarketSelectionKeys = new Set<string>();
    const priorFixtureWildcardKeys = new Set<string>();
    const priorFixtureKeys = new Set<string>();
    for (const row of priorLegRows.results ?? []) {
      const status = String(row["linked_coupon_status"] ?? "").toLowerCase();
      const active = ["pending", "open", "in_play"].includes(status);
      const linkedName = String(row["linked_coupon_name"] ?? "");
      const automaticForTargetDay = linkedName.startsWith("MONEYBALL AUTO ") &&
        getCouponEffectiveBrusselsDay({
          created_at: String(row["linked_coupon_created_at"] ?? ""),
          notes: String(row["linked_coupon_notes"] ?? ""),
        }) === targetDateKey;
      const kickoffMs = Date.parse(String(row["kickoff_at"] ?? ""));
      const priorKickoffIsInScopeWindow = input.options.scanScope === "global"
        ? isFutureBrusselsKickoffWithinDays(String(row["kickoff_at"] ?? ""), nowMs)
        : Number.isFinite(kickoffMs) && brusselsDayKey(new Date(kickoffMs)) === targetDateKey;
      if (!(active || automaticForTargetDay) || !priorKickoffIsInScopeWindow) continue;
      const priorGlobal = String(row["linked_coupon_notes"] ?? "").includes("GLOBAL_COUPON_SCOPE_V1") ||
        String(row["linked_coupon_name"] ?? "").startsWith("MONEYBALL AUTO GLOBAL ");
      if (priorGlobal !== (input.options.scanScope === "global")) continue;
      const fixtureKey = scopedFixtureKey(row as unknown as Match, input.options.scanScope);
      if (input.options.scanScope === "europe") priorFixtureKeys.add(fixtureKey);
      const market = row["prior_prediction_type"];
      const selection = row["prior_pick"];
      const marketSelectionKey = europeanFixtureMarketSelectionKey(fixtureKey, market, selection);
      // Old/manual legacy legs without a reliable market/selection remain fixture-wide reservations.
      if (marketSelectionKey === fixtureKey) priorFixtureWildcardKeys.add(fixtureKey);
      else priorMarketSelectionKeys.add(marketSelectionKey);
    }

    const matchById = new Map(matches.map((match) => [match.id, match]));
    // A fixture may be reused across separate coupons only with a different
    // analyzed market selection. Within each individual coupon it stays unique.
    for (const couponPredictionIds of input.coupons) {
      const couponFixtureKeys = couponPredictionIds.map((predictionId) => {
        const prediction = predictionById.get(predictionId);
        const match = prediction ? matchById.get(prediction.match_id) : null;
        return match ? scopedFixtureKey(match as unknown as Match, input.options.scanScope) : "";
      });
      if (couponFixtureKeys.some((key) => !key) ||
          new Set(couponFixtureKeys).size !== couponFixtureKeys.length) {
        return jsonResponse({
          ok: false,
          error: "DUPLICATE_EUROPEAN_MATCH",
          message: "Każdy pojedynczy kupon może zawierać tylko jeden typ z danego meczu.",
        }, 409);
      }
    }

    // EUROPA reserves a fixture across the entire daily package, not merely
    // one exact market/selection. This is enforced server-side across all
    // coupons in this request and coupons already saved for the target day.
    if (input.options.scanScope === "europe") {
      const requestedFixtureKeys = new Set<string>();
      for (const couponPredictionIds of input.coupons) {
        for (const predictionId of couponPredictionIds) {
          const prediction = predictionById.get(predictionId);
          const match = prediction ? matchById.get(prediction.match_id) : null;
          if (!prediction || !match) continue;
          const fixtureKey = scopedFixtureKey(match as unknown as Match, "europe");
          if (priorFixtureKeys.has(fixtureKey) || requestedFixtureKeys.has(fixtureKey)) {
            return jsonResponse({
              ok: false,
              error: "DUPLICATE_EUROPEAN_MATCH",
              match_id: match.id,
              prediction_id: prediction.id,
              match_reason: "FIXTURE_ALREADY_RESERVED_IN_DAILY_PACKAGE",
              message: "Mecz może wystąpić tylko raz w całym dziennym pakiecie EUROPA, niezależnie od rynku.",
            }, 409);
          }
          requestedFixtureKeys.add(fixtureKey);
        }
      }
    }

    // Reject only an exact fixture + market + selection already present on a
    // qualifying coupon. Other independently analyzed markets remain eligible.
    for (const predictionId of predictionIds) {
      const prediction = predictionById.get(predictionId);
      const match = prediction ? matchById.get(prediction.match_id) : null;
      if (!prediction || !match) continue;
      const fixtureKey = scopedFixtureKey(match as unknown as Match, input.options.scanScope);
      const marketSelectionKey = europeanFixtureMarketSelectionKey(
        fixtureKey,
        prediction.market,
        prediction.selection,
      );
      if (priorFixtureWildcardKeys.has(fixtureKey) || priorMarketSelectionKeys.has(marketSelectionKey)) {
        return jsonResponse({
          ok: false,
          error: "DUPLICATE_MARKET_PICK",
          match_id: match.id,
          prediction_id: prediction.id,
          market: prediction.market,
          selection: prediction.selection,
          message: "Ten dokładny typ z tego meczu (rynek + selekcja) jest już wykorzystany w innym aktywnym lub dzisiejszym kuponie.",
        }, 409);
      }
    }
    const currentQuoteByPredictionId = new Map<string, AcceptedCouponQuote>();
    const effectiveProbabilityByPredictionId = new Map<string, number>();
    const calibrationDecisionByPredictionId = new Map<string, CouponProbabilityDecision>();
    const usedMarketSelectionKeys = new Set<string>();
    for (const predictionId of predictionIds) {
      const prediction = predictionById.get(predictionId)!;
      const match = matchById.get(prediction.match_id);
      const globalPrediction = isGlobalCouponPrediction(prediction);
      const eligiblePrediction = globalPrediction ? { ...prediction, verdict: "WYBRANY", rejection_reason: null } : prediction;
      if (!isEligibleCouponPredictionForFreshQuote(eligiblePrediction as never, input.options.scanScope === "global")) {
        return jsonResponse({ ok: false, error: "PREDICTION_NOT_ELIGIBLE", prediction_id: predictionId }, 409);
      }
      const kickoffMs = match?.kickoff_at ? Date.parse(match.kickoff_at) : NaN;
      const matchStatus = String(match?.status ?? "").toLowerCase();
      const matchReason = !match
        ? "MATCH_MISSING"
        : !(input.options.scanScope === "global"
          ? globalPrediction && isEligibleGlobalCouponMatch(match)
          : !globalPrediction && isEligibleEuropeanMatch(match as unknown as Match))
          ? (input.options.scanScope === "global" ? "GLOBAL_COMPETITION_OR_TEAM_SCOPE" : "EUROPEAN_COMPETITION_OR_TEAM_SCOPE")
          : !match.kickoff_at || !Number.isFinite(kickoffMs)
            ? "KICKOFF_MISSING_OR_INVALID"
            : !(input.options.scanScope === "global"
              ? isFutureBrusselsKickoffWithinDays(match.kickoff_at, nowMs)
              : brusselsDayKey(new Date(kickoffMs)) === targetDateKey)
              ? (input.options.scanScope === "global" ? "GLOBAL_KICKOFF_OUTSIDE_WINDOW" : targetDateKey === todayKey ? "NOT_TODAY_IN_BRUSSELS" : "NOT_TARGET_DATE_IN_BRUSSELS")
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

      const calibrationDecision: CouponProbabilityDecision = prediction.model_version.startsWith("MONEYBALL D1 POISSON 1.0")
        ? calibrateCouponLegProbability(
            Number(prediction.probability),
            prediction.market,
            prediction.selection,
            couponMarketCalibration,
            input.options.scanScope === "europe" ? match?.competition ?? null : null,
            input.options.scanScope === "europe" ? "EUROPA" : "LEGACY",
          )
        : {
            model_probability: Number(prediction.probability),
            effective_probability: Number(prediction.probability),
            haircut_percentage_points: 0,
            calibration_sample: 0,
            mean_predicted_probability_percent: null,
            observed_hit_rate_percent: null,
            overconfidence_gap_percentage_points: null,
          };
      if (calibrationDecision.effective_probability <= 65) {
        return jsonResponse({
          ok: false,
          error: "CALIBRATION_ADJUSTED_PROBABILITY_TOO_LOW",
          prediction_id: predictionId,
          calibration_sample: calibrationDecision.calibration_sample,
          model_probability: calibrationDecision.model_probability,
          effective_probability: calibrationDecision.effective_probability,
          haircut_percentage_points: calibrationDecision.haircut_percentage_points,
          message: "Po korekcie wiarygodności tego rynku prawdopodobieństwo spadło do 65% lub niżej. Generator powinien przejść do następnego typu, bez obniżania progów.",
        }, 409);
      }
      const probabilityForDecision = {
        ...prediction,
        probability: calibrationDecision.effective_probability,
      };

      const fixtureKey = scopedFixtureKey(match as unknown as Match, input.options.scanScope);
      const marketSelectionKey = europeanFixtureMarketSelectionKey(
        fixtureKey,
        prediction.market,
        prediction.selection,
      );
      if (usedMarketSelectionKeys.has(marketSelectionKey)) {
        return jsonResponse({
          ok: false,
          error: "DUPLICATE_MARKET_PICK",
          match_id: prediction.match_id,
          prediction_id: prediction.id,
          market: prediction.market,
          selection: prediction.selection,
        }, 409);
      }
      usedMarketSelectionKeys.add(marketSelectionKey);
      if (outcomeOnly) {
        if (input.options.couponType === "JACKPOT" &&
            !hasMinimumJackpotLegProbability(calibrationDecision.effective_probability)) {
          return jsonResponse({
            ok: false,
            error: "JACKPOT_PROBABILITY_TOO_LOW",
            prediction_id: predictionId,
            effective_probability: calibrationDecision.effective_probability,
          }, 409);
        }
        effectiveProbabilityByPredictionId.set(predictionId, calibrationDecision.effective_probability);
        calibrationDecisionByPredictionId.set(predictionId, calibrationDecision);
        continue;
      }

      // Reuse the exact fresh quote snapshot used by the completed scan decision.
      // Do not query the provider-odds cache again or silently switch bookmaker/price
      // between the model decision and coupon creation. The first historical odds
      // lock remains separately immutable for audit.
      const coverage = prediction.data_coverage && typeof prediction.data_coverage === "object"
        ? prediction.data_coverage as Record<string, unknown>
        : null;
      const isManualSource = String(coverage?.["odds_source"] ?? "").trim().toLowerCase() === "manual";
      const kickoffAt = String(match?.kickoff_at ?? "");
      const manualQuoteIsConfirmed = isManualSource && !!coverage && (
        input.options.scanScope === "europe"
          ? isConfirmedPrematchManualQuoteForKickoff(prediction.odds, coverage, kickoffAt, nowMs)
          : hasFreshConfirmedOdds(prediction as never, nowMs) &&
            isFreshConfirmedManualQuote(prediction.odds, coverage, nowMs)
      );
      const decisionQuote = selectFreshDecisionQuoteForCoupon(
        { ...prediction, kickoff_at: input.options.scanScope === "europe" ? match?.kickoff_at ?? null : null },
        calibrationDecision.effective_probability,
        nowMs,
        minimumExpectedValue,
        input.options.couponType === "MAIN" ? 1.4 : 1,
        input.options.scanScope === "europe",
      );
      const currentQuote: AcceptedCouponQuote | null = manualQuoteIsConfirmed && coverage
        ? {
            odds: Number(prediction.odds),
            provider: "manual",
            bookmaker: String(coverage["odds_bookmaker"] ?? ""),
            capturedAt: String(coverage["odds_captured_at"] ?? ""),
            quoteId: String(coverage["odds_quote_id"] ?? ("manual:" + prediction.id)),
            providerPolledAt: coverage["odds_provider_polled_at"] == null ? null : String(coverage["odds_provider_polled_at"]),
            priceTimestamp: coverage["odds_price_timestamp"] == null ? null : String(coverage["odds_price_timestamp"]),
            sourceUrl: coverage["odds_source_url"] == null ? null : String(coverage["odds_source_url"]),
            phase: String(coverage["odds_phase"] ?? "prematch"),
            suspended: coverage["odds_suspended"] === true || Number(coverage["odds_suspended"]) === 1,
            decidedAt: String(coverage["odds_captured_at"] ?? ""),
          }
        : decisionQuote
          ? {
              odds: decisionQuote.odds,
              provider: decisionQuote.provider,
              bookmaker: decisionQuote.bookmaker,
              capturedAt: decisionQuote.capturedAt,
              quoteId: decisionQuote.sourceQuoteId ?? decisionQuote.id,
              observationId: decisionQuote.recordKind ? decisionQuote.id : null,
              providerPolledAt: decisionQuote.providerPolledAt || null,
              priceTimestamp: decisionQuote.priceTimestamp || null,
              sourceUrl: null,
              phase: decisionQuote.phase,
              suspended: decisionQuote.suspended,
              decidedAt: decisionQuote.decidedAt,
              sourceQuoteId: decisionQuote.sourceQuoteId ?? null,
              recordKind: decisionQuote.recordKind ?? null,
            }
          : null;
      if (!currentQuote) {
        return jsonResponse({
          ok: false,
          error: "ODDS_NOT_CURRENT",
          prediction_id: predictionId,
          message: "Brak potwierdzonego snapshotu kursu dla dokładnego rynku i selekcji w kompletnym skanie " + (input.options.scanScope === "global" ? "GLOBAL" : "EUROPA") + "; kupon nie będzie szukał ani podmieniał kursu po skanie.",
        }, 409);
      }
      if (input.options.scanScope === "europe" && String(currentQuote.provider).trim().toLowerCase() !== "manual") {
        const oddsDb = env?.ODDS;
        if (!oddsDb) {
          return jsonResponse({
            ok: false,
            error: "ODDS_NOT_CURRENT",
            prediction_id: predictionId,
            message: "Nie można odczytać potwierdzonego zapisu kursu z bazy obserwacji przedmeczowych.",
          }, 409);
        }

        if (currentQuote.recordKind) {
          // The selected price is an immutable observation, not the mutable
          // provider_odds cache. Verify the exact observation and reject races
          // instead of silently switching to another price during coupon save.
          let storedHistoricalQuote: Record<string, unknown> | null = null;
          try {
            storedHistoricalQuote = await oddsDb.prepare(
              "SELECT observation_id,source_quote_id,match_id,provider,bookmaker,odds,suspended,phase," +
                "price_timestamp,provider_polled_at,captured_at,raw_quote,mapped_market,mapped_selection,record_kind " +
                "FROM provider_odds_observations WHERE owner_id=? AND observation_id=? AND match_id=? LIMIT 1"
            ).bind(user.id, currentQuote.observationId ?? "", prediction.match_id).first<Record<string, unknown>>();
          } catch {
            return jsonResponse({
              ok: false,
              error: "ODDS_NOT_CURRENT",
              prediction_id: predictionId,
              message: "Nie udało się potwierdzić ostatniej zapisanej obserwacji kursu. Kupon nie został zapisany.",
            }, 409);
          }
          const kickoffAt = String(match?.kickoff_at ?? "");
          const historicalQuote = storedHistoricalQuote ? {
            odds: Number(storedHistoricalQuote["odds"]),
            provider: String(storedHistoricalQuote["provider"] ?? ""),
            bookmaker: String(storedHistoricalQuote["bookmaker"] ?? ""),
            phase: String(storedHistoricalQuote["phase"] ?? ""),
            suspended: storedHistoricalQuote["suspended"] === true || Number(storedHistoricalQuote["suspended"]) === 1,
            mapped_market: String(storedHistoricalQuote["mapped_market"] ?? ""),
            mapped_selection: String(storedHistoricalQuote["mapped_selection"] ?? ""),
            captured_at: String(storedHistoricalQuote["captured_at"] ?? ""),
            provider_polled_at: String(storedHistoricalQuote["provider_polled_at"] ?? ""),
            price_timestamp: String(storedHistoricalQuote["price_timestamp"] ?? ""),
          } : null;
          const sameDecision = Boolean(storedHistoricalQuote && historicalQuote &&
            String(storedHistoricalQuote["observation_id"]) === String(currentQuote.observationId ?? "") &&
            (!currentQuote.sourceQuoteId || String(storedHistoricalQuote["source_quote_id"]) === currentQuote.sourceQuoteId) &&
            String(storedHistoricalQuote["record_kind"]) === currentQuote.recordKind &&
            Number(storedHistoricalQuote["odds"]) === currentQuote.odds &&
            String(storedHistoricalQuote["provider"] ?? "") === currentQuote.provider &&
            String(storedHistoricalQuote["bookmaker"] ?? "") === currentQuote.bookmaker &&
            String(storedHistoricalQuote["phase"] ?? "").toLowerCase() === currentQuote.phase.toLowerCase() &&
            String(storedHistoricalQuote["mapped_market"] ?? "").toUpperCase() === String(prediction.market ?? "").toUpperCase() &&
            String(storedHistoricalQuote["mapped_selection"] ?? "").toUpperCase() === String(prediction.selection ?? "").toUpperCase() &&
            String(storedHistoricalQuote["captured_at"] ?? "") === currentQuote.capturedAt &&
            String(storedHistoricalQuote["provider_polled_at"] ?? "") === String(currentQuote.providerPolledAt ?? "") &&
            String(storedHistoricalQuote["price_timestamp"] ?? "") === String(currentQuote.priceTimestamp ?? "") &&
            historicalQuote.suspended === false &&
            isConfirmedPrematchProviderQuoteForKickoff(historicalQuote, kickoffAt, nowMs));
          const oddsPapiMappingValid = String(currentQuote.provider).trim().toLowerCase() !== "oddspapi" ||
            (sameDecision && isOddsPapiStoredQuoteMappingValid(
              storedHistoricalQuote?.["raw_quote"],
              storedHistoricalQuote?.["mapped_market"],
              storedHistoricalQuote?.["mapped_selection"],
            ));
          if (!sameDecision || !oddsPapiMappingValid) {
            return jsonResponse({
              ok: false,
              error: "ODDS_NOT_CURRENT",
              prediction_id: predictionId,
              message: "Ostatnia obserwacja kursu nie zgadza się z zapisaną decyzją dla tego meczu i selekcji. Kupon nie został zapisany ani podmieniony.",
            }, 409);
          }
        } else {
          // Compatibility fallback for a genuinely fresh cache quote when the
          // append-only observation table could not be loaded during this scan.
          const freshCacheQuote = {
            odds: currentQuote.odds,
            provider: currentQuote.provider,
            bookmaker: currentQuote.bookmaker,
            phase: currentQuote.phase,
            suspended: currentQuote.suspended,
            mapped_market: String(prediction.market ?? ""),
            mapped_selection: String(prediction.selection ?? ""),
            captured_at: currentQuote.capturedAt,
            provider_polled_at: currentQuote.providerPolledAt,
            price_timestamp: currentQuote.priceTimestamp,
          };
          if (!isFreshConfirmedProviderQuote(freshCacheQuote, nowMs)) {
            return jsonResponse({
              ok: false,
              error: "ODDS_NOT_CURRENT",
              prediction_id: predictionId,
              message: "Brak zweryfikowanego zapisu kursu przedmeczowego. Odśwież skan; nie użyto niepotwierdzonej ceny.",
            }, 409);
          }
          if (String(currentQuote.provider).trim().toLowerCase() === "oddspapi") {
            let storedOddsPapiQuote: {
              raw_quote: string | null;
              mapped_market: string | null;
              mapped_selection: string | null;
            } | null = null;
            try {
              storedOddsPapiQuote = await oddsDb.prepare(
                "SELECT raw_quote,mapped_market,mapped_selection FROM provider_odds " +
                  "WHERE owner_id=? AND id=? AND match_id=? AND provider='OddsPapi' LIMIT 1"
              ).bind(user.id, currentQuote.quoteId, prediction.match_id).first();
            } catch {
              return jsonResponse({
                ok: false,
                error: "ODDS_NOT_CURRENT",
                prediction_id: predictionId,
                message: "Nie udało się potwierdzić źródłowego rynku OddsPapi. Kupon nie został zapisany.",
              }, 409);
            }
            if (!storedOddsPapiQuote ||
                String(storedOddsPapiQuote.mapped_market ?? "").toUpperCase() !== String(prediction.market ?? "").toUpperCase() ||
                String(storedOddsPapiQuote.mapped_selection ?? "").toUpperCase() !== String(prediction.selection ?? "").toUpperCase() ||
                !isOddsPapiStoredQuoteMappingValid(
                  storedOddsPapiQuote.raw_quote,
                  storedOddsPapiQuote.mapped_market,
                  storedOddsPapiQuote.mapped_selection,
                )) {
              return jsonResponse({
                ok: false,
                error: "ODDS_NOT_CURRENT",
                prediction_id: predictionId,
                message: "Źródłowy typ rynku OddsPapi nie zgadza się z prognozą. Podejrzany kurs został odrzucony.",
              }, 409);
            }
          }
        }
      } else if (String(currentQuote.provider).trim().toLowerCase() === "oddspapi") {
        // GLOBAL keeps its existing immutable quote-ID and source-mapping check.
        const oddsDb = env?.ODDS;
        if (!oddsDb) {
          return jsonResponse({
            ok: false,
            error: "ODDS_NOT_CURRENT",
            prediction_id: predictionId,
            message: "Nie można zweryfikować źródłowego rynku kursu OddsPapi. Kupon został zablokowany do ponownego skanu.",
          }, 409);
        }
        let storedOddsPapiQuote: {
          raw_quote: string | null;
          mapped_market: string | null;
          mapped_selection: string | null;
        } | null = null;
        try {
          storedOddsPapiQuote = await oddsDb.prepare(
            "SELECT raw_quote,mapped_market,mapped_selection FROM provider_odds " +
              "WHERE owner_id=? AND id=? AND match_id=? AND provider='OddsPapi' LIMIT 1"
          ).bind(user.id, currentQuote.quoteId, prediction.match_id).first();
        } catch {
          return jsonResponse({
            ok: false,
            error: "ODDS_NOT_CURRENT",
            prediction_id: predictionId,
            message: "Nie udało się potwierdzić źródłowego rynku OddsPapi w bazie kursów. Kupon nie został zapisany.",
          }, 409);
        }
        const storedMarket = String(storedOddsPapiQuote?.mapped_market ?? "").trim().toUpperCase();
        const storedSelection = String(storedOddsPapiQuote?.mapped_selection ?? "").trim().toUpperCase();
        if (!storedOddsPapiQuote ||
            storedMarket !== String(prediction.market ?? "").trim().toUpperCase() ||
            storedSelection !== String(prediction.selection ?? "").trim().toUpperCase() ||
            !isOddsPapiStoredQuoteMappingValid(
              storedOddsPapiQuote.raw_quote,
              storedOddsPapiQuote.mapped_market,
              storedOddsPapiQuote.mapped_selection,
            )) {
          return jsonResponse({
            ok: false,
            error: "ODDS_NOT_CURRENT",
            prediction_id: predictionId,
            message: "Źródłowy typ rynku OddsPapi nie zgadza się z typem prognozy. Podejrzany kurs został odrzucony; uruchom ponownie skan.",
          }, 409);
        }
      }
      if (input.options.couponType === "JACKPOT" && !hasMinimumJackpotLegProbability(calibrationDecision.effective_probability)) {
        return jsonResponse({
          ok: false,
          error: "JACKPOT_PROBABILITY_TOO_LOW",
          prediction_id: predictionId,
          model_probability: calibrationDecision.model_probability,
          effective_probability: calibrationDecision.effective_probability,
          haircut_percentage_points: calibrationDecision.haircut_percentage_points,
          calibration_sample: calibrationDecision.calibration_sample,
          message: "Każda noga JACKPOT PRIME wymaga prawdopodobieństwa po korekcie wiarygodności co najmniej 80%.",
        }, 409);
      }
      if (input.options.couponType === "MAIN" && !hasMinimumMainSingleOdds(currentQuote.odds)) {
        return jsonResponse({
          ok: false,
          error: "MAIN_ODDS_BELOW_MINIMUM",
          prediction_id: predictionId,
          message: "Każdy kupon MAIN wymaga potwierdzonego kursu przedmeczowego co najmniej 1,40. Wybierz kolejny typ bez obniżania progu.",
        }, 409);
      }
      if (!hasMinimumCouponExpectedValue({ ...probabilityForDecision, odds: currentQuote.odds } as never, minimumExpectedValue)) {
        return jsonResponse({
          ok: false,
          error: "EXPECTED_VALUE_TOO_LOW",
          prediction_id: predictionId,
          message: minimumExpectedValue >= 0.05
            ? "Każda noga JACKPOT/TADZIA wymaga EV co najmniej +5% przy zapisanym, potwierdzonym kursie przedmeczowym."
            : "Zapisany, potwierdzony kurs przedmeczowy nie zapewnia minimalnej wartości oczekiwanej +3%.",
        }, 409);
      }
      currentQuoteByPredictionId.set(predictionId, currentQuote);
      effectiveProbabilityByPredictionId.set(predictionId, calibrationDecision.effective_probability);
      calibrationDecisionByPredictionId.set(predictionId, calibrationDecision);

    }

    const couponIds: string[] = [];
    const statements = [];
    const baseTime = Date.now();
    for (const [couponIndex, ids] of input.coupons.entries()) {
      const selected = ids.map((id) => predictionById.get(id)!);
      const selectedQuoteRows = selected.map((prediction) => ({
        prediction,
        quote: currentQuoteByPredictionId.get(prediction.id) ?? null,
      }));
      if (!outcomeOnly && selectedQuoteRows.some((item) => !item.quote)) {
        return jsonResponse({
          ok: false,
          error: "ODDS_SNAPSHOT_MISSING",
          message: "Nie można utworzyć kuponu: przynajmniej jedna noga nie ma zapisanego, potwierdzonego snapshotu kursu.",
        }, 409);
      }
      const selectedWithQuotes = selectedQuoteRows.map(({ prediction, quote }) => ({
        prediction,
        quote,
        oddsSnapshot: outcomeOnly || !quote ? null : buildCouponLegOddsSnapshot({
          ...quote,
          sourceUrl: quote.sourceUrl,
          observationId: quote.observationId ?? null,
          recordKind: quote.recordKind ?? null,
          kickoffAt: String(matchById.get(prediction.match_id)?.kickoff_at ?? ""),
          scanScope: input.options.scanScope,
        }),
        effectiveProbability: effectiveProbabilityByPredictionId.get(prediction.id) ?? Number(prediction.probability),
        calibration: calibrationDecisionByPredictionId.get(prediction.id) ?? null,
      }));
      const odds = outcomeOnly
        ? null
        : calculateCouponOdds(selectedWithQuotes.map((item) => item.oddsSnapshot!.odds));
      if (!outcomeOnly && input.options.couponType === "JACKPOT" && odds != null && odds < 2.8) {
        return jsonResponse({
          ok: false,
          error: "JACKPOT_ODDS_TOO_LOW",
          message: "Trzy nogi JACKPOT PRIME nie osiągają AKO 2,80 na zapisanych, potwierdzonych kursach przedmeczowych. Kupon pominięty; nie dodajemy kolejnego meczu.",
        }, 409);
      }
      if (!outcomeOnly && input.options.couponType === "JACKPOT" && odds != null && odds > 3.0) {
        const excluded = selectedWithQuotes.reduce((best, item) => item.oddsSnapshot!.odds > best.oddsSnapshot!.odds ? item : best);
        return jsonResponse({
          ok: false,
          error: "JACKPOT_ODDS_TOO_HIGH",
          prediction_id: excluded.prediction.id,
          message: "Trzy nogi JACKPOT PRIME przekraczają AKO 3,00. Wybierz inny zestaw trzech kwalifikujących się typów.",
        }, 409);
      }
      const potentialReturn = !outcomeOnly && odds != null
        ? calculateCouponPotentialReturn(input.options.stake, odds)
        : null;
      const couponId = crypto.randomUUID();
      const couponName = input.options.namePrefix + " #" + (input.options.nameStartNumber + couponIndex);
      const createdAt = new Date(baseTime + couponIndex).toISOString();
      couponIds.push(couponId);

      const quoteEvidence = outcomeOnly
        ? "OUTCOME_ONLY_NO_PRICE: kupon wyłącznie statystyczny; bez kursu, stawki, EV i wypłaty"
        : selectedWithQuotes.map(({ prediction, quote }) => {
            const match = matchById.get(prediction.match_id);
            const fixture = match
              ? String(match.home_team ?? "") + " – " + String(match.away_team ?? "")
              : prediction.match_id;
            return fixture + ": " + quote!.odds.toFixed(2) + " (" + quote!.provider + " / " +
              quote!.bookmaker + "; " + quote!.capturedAt + ")";
          }).join(" | ");
      const quoteEvidenceSnapshot = outcomeOnly ? [] : selectedWithQuotes.map(({ prediction, quote, oddsSnapshot }) => ({
        match_id: prediction.match_id,
        prediction_id: prediction.id,
        odds: oddsSnapshot!.odds,
        provider: oddsSnapshot!.odds_source,
        bookmaker: oddsSnapshot!.odds_bookmaker,
        captured_at: oddsSnapshot!.odds_captured_at,
        provider_polled_at: oddsSnapshot!.odds_provider_polled_at,
        price_timestamp: oddsSnapshot!.odds_price_timestamp,
        source_url: oddsSnapshot!.odds_source_url,
        decision_quote_id: oddsSnapshot!.odds_quote_id,
        source_quote_id: oddsSnapshot!.odds_quote_id,
        observation_id: oddsSnapshot!.odds_observation_id,
        record_kind: oddsSnapshot!.odds_record_kind,
        decision_at: quote!.decidedAt,
        quote_policy: oddsSnapshot!.odds_snapshot_policy,
      }));
      const calibrationEvidence = selectedWithQuotes
        .filter((item) => (item.calibration?.haircut_percentage_points ?? 0) > 0)
        .map(({ prediction, calibration, effectiveProbability }) =>
          prediction.market + "/" + prediction.selection + ": P " +
          Number(prediction.probability).toFixed(1) + "% → " + effectiveProbability.toFixed(1) +
          "% (N=" + calibration!.calibration_sample + ", korekta " +
          calibration!.haircut_percentage_points.toFixed(1) + " pp)"
        ).join(" | ");
      const couponNotes = [
        input.options.scanScope === "global" ? "GLOBAL_COUPON_SCOPE_V1" : "",
        outcomeOnly
          ? "EUROPA_OUTCOME_ONLY_V1: kupon statystyczny oparty na prognozach po kalibracji; bez kursu, EV, stawki, potencjalnej wypłaty i wpisu portfela."
          : input.options.scanScope === "global"
            ? "GLOBAL_PRICE_LOCK_V1: first confirmed pre-match odds snapshot is immutable after capture; later scans do not reprice saved predictions or coupon legs."
            : "EUROPA_PRICE_SNAPSHOT_V2: the saved coupon leg uses the last confirmed pre-match bookmaker observation found by its scan; the saved price is immutable and is not guaranteed to remain available at the bookmaker.",
        input.options.bootstrapG6 === true ? "GLOBAL_G6_BOOTSTRAP_V1: one-off, single-leg virtual MAIN coupon created only after G3 PASS and live G4 PASS; ordinary GLOBAL generation remains closed until G6 PASS." : "",
        input.options.notes?.trim() ?? "",
        "COUPON_TARGET_DATE_V1:" + targetDateKey,
        outcomeOnly ? "" : "EV i łączne P kuponu liczone po korekcie historycznej wiarygodności rynku; źródłowe P prognozy pozostaje niezmienione.",
        calibrationEvidence ? "COUPON_MARKET_CALIBRATION_V1: " + calibrationEvidence : "",
        quoteEvidence,
        outcomeOnly ? "" : "CURRENT_ODDS_SNAPSHOT_V1:" + JSON.stringify(quoteEvidenceSnapshot),
      ].filter(Boolean).join(" | ");

      // Prediction rows keep their immutable historical odds. The coupon legs
      // store the actual fresh prices used for the combined odds and payout.
      for (const prediction of selected) {
        statements.push(insertPredictionMirror(db, prediction));
      }

      statements.push(db.prepare(
        "INSERT INTO coupons " +
          "(id, owner_id, scan_run_id, name, coupon_type, status, target_legs, " +
          "combined_odds, stake, potential_return, created_at, notes, total_odds, " +
          "combined_probability, source_class) " +
          "VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(
        couponId,
        user.id,
        input.options.scanRunId ?? null,
        couponName,
        input.options.couponType,
        input.options.targetLegs,
        outcomeOnly ? null : odds,
        outcomeOnly ? null : input.options.stake,
        potentialReturn,
        createdAt,
        couponNotes,
        outcomeOnly ? null : odds,
        selectedWithQuotes.reduce((total, item) => total * (item.effectiveProbability / 100), 1) * 100,
        outcomeOnly ? "PAPER" : "MODEL",
      ));

      for (const [legIndex, item] of selectedWithQuotes.entries()) {
        const { prediction, quote } = item;
        statements.push(db.prepare(
          "INSERT INTO coupon_legs " +
            "(id, owner_id, coupon_id, prediction_id, leg_number, odds, odds_source, odds_bookmaker, odds_quote_id, odds_captured_at, odds_provider_polled_at, odds_price_timestamp, odds_source_url, odds_snapshot_policy, status, created_at, match_id, prediction_type, pick, probability, result_status) " +
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, 'pending')",
        ).bind(
          crypto.randomUUID(),
          user.id,
          couponId,
          prediction.id,
          legIndex + 1,
          item.oddsSnapshot?.odds ?? null,
          item.oddsSnapshot?.odds_source ?? null,
          item.oddsSnapshot?.odds_bookmaker ?? null,
          item.oddsSnapshot?.odds_quote_id ?? null,
          item.oddsSnapshot?.odds_captured_at ?? null,
          item.oddsSnapshot?.odds_provider_polled_at ?? null,
          item.oddsSnapshot?.odds_price_timestamp ?? null,
          item.oddsSnapshot?.odds_source_url ?? null,
          item.oddsSnapshot?.odds_snapshot_policy ?? (outcomeOnly ? "OUTCOME_ONLY_NO_PRICE" : null),
          createdAt,
          prediction.match_id,
          prediction.market,
          prediction.selection,
          item.effectiveProbability,
        ));
      }

      if (!outcomeOnly) {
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
    }

    // Mark an analytical proposal as promoted only when one newly-created
    // active coupon contains every leg in that proposal. A few matching legs
    // spread over separate coupons do not count as a promoted package.
    if (!outcomeOnly && input.options.scanScope === "europe" && couponIds.length > 0) {
      statements.push(db.prepare(
        "UPDATE coupon_proposals AS cp SET status='PROMOTED',updated_at=? " +
        "WHERE cp.owner_id=? AND cp.status='WAITING_FOR_ODDS' AND cp.target_date=? " +
        "AND EXISTS (SELECT 1 FROM coupons c WHERE c.owner_id=cp.owner_id " +
        "AND c.id IN (" + couponIds.map(() => "?").join(",") + ") " +
        "AND NOT EXISTS (SELECT 1 FROM coupon_proposal_legs pl WHERE pl.owner_id=cp.owner_id " +
        "AND pl.proposal_id=cp.id AND NOT EXISTS (SELECT 1 FROM coupon_legs cl " +
        "WHERE cl.owner_id=c.owner_id AND cl.coupon_id=c.id AND cl.prediction_id=pl.prediction_id)))",
      ).bind(new Date().toISOString(), user.id, targetDateKey, ...couponIds));
    }

    // The receipt is deliberately the last statement. If the key already
    // exists, D1 rolls back all statements above; a retry then reads the
    // first transaction's receipt and returns its original IDs.
    statements.push(db.prepare(
      "INSERT INTO moneyball_coupon_requests (owner_id, request_id, coupon_ids, created_at) VALUES (?, ?, ?, ?)",
    ).bind(user.id, input.request_id, JSON.stringify(couponIds), new Date().toISOString()));

    if (input.options.bootstrapG6 === true) {
      const reserved = await reserveD1GlobalG6BootstrapLock(db, user.id, input.request_id);
      if (!reserved) {
        return jsonResponse({
          ok: false,
          error: "GLOBAL_G6_BOOTSTRAP_ALREADY_RESERVED",
          message: "Jedyny kupon kontrolny G6 jest już zapisywany albo został wykorzystany. Nie tworzę drugiego kuponu.",
        }, 409);
      }
      globalBootstrapLockRequestId = input.request_id;
    }

    const results = await db.batch(statements);
    if (results.some((result) => !result.success)) {
      if (globalBootstrapLockRequestId) {
        await releaseD1GlobalG6BootstrapLock(db, user.id, globalBootstrapLockRequestId).catch(() => undefined);
        globalBootstrapLockRequestId = null;
      }
      return jsonResponse({ ok: false, error: "COUPON_BATCH_FAILED" }, 503);
    }

    if (globalBootstrapLockRequestId) {
      const completed = await completeD1GlobalG6BootstrapLock(
        db, user.id, globalBootstrapLockRequestId, couponIds[0] ?? "",
      ).catch(() => false);
      if (!completed) {
        console.error("[moneyball-global-g6-bootstrap] coupon committed but lock completion failed");
      }
      globalBootstrapLockRequestId = null;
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
    if (ownerId && globalBootstrapLockRequestId) {
      await releaseD1GlobalG6BootstrapLock(db, ownerId, globalBootstrapLockRequestId).catch(() => undefined);
      globalBootstrapLockRequestId = null;
    }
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
