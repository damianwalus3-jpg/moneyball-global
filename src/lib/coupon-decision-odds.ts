import { JACKPOT_MIN_LEG_PROBABILITY } from "./domain";
import {
  isConfirmedPrematchProviderQuoteForKickoff,
  isFreshCouponQuoteForKickoff,
  selectConfirmedPrematchProviderQuoteForExpectedValue,
} from "../../supabase/functions/_shared/coupon-quote-freshness";
import {
  compareProviderQuotes,
  isFreshConfirmedProviderQuote,
  selectProviderQuoteForMinimumExpectedValue,
  type ProviderOddsQuote,
} from "../../supabase/functions/_shared/provider-odds-validation";

export interface CouponDecisionQuote {
  id: string;
  odds: number;
  provider: string;
  bookmaker: string;
  capturedAt: string;
  providerPolledAt: string;
  priceTimestamp: string;
  phase: string;
  suspended: boolean;
  decidedAt: string;
  sourceQuoteId?: string;
  recordKind?: "BASELINE_CACHE" | "LIVE_OBSERVATION";
}

export interface CouponDecisionQuotePrediction {
  market: string;
  selection: string;
  kickoff_at?: string | null;
  data_coverage?: Record<string, unknown> | string | null;
}

function isFreshDecisionQuoteForPrediction(
  quote: ProviderOddsQuote,
  prediction: CouponDecisionQuotePrediction,
  nowMs: number,
  allowHistoricalPreMatch = false,
): boolean {
  const kickoffAt = String(prediction.kickoff_at ?? "").trim();
  if (allowHistoricalPreMatch && kickoffAt) {
    return isConfirmedPrematchProviderQuoteForKickoff(quote, kickoffAt, nowMs);
  }
  return kickoffAt
    ? isFreshCouponQuoteForKickoff(quote, kickoffAt, nowMs)
    : isFreshConfirmedProviderQuote(quote, nowMs);
}

function readDecisionCoverage(value: CouponDecisionQuotePrediction["data_coverage"]): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function toDecisionQuoteOption(value: unknown, market: string, selection: string): (ProviderOddsQuote & { id: string; source_quote_id?: string; record_kind?: "BASELINE_CACHE" | "LIVE_OBSERVATION" }) | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const id = String(row["id"] ?? "").trim();
  const mappedMarket = String(row["mapped_market"] ?? "").trim().toUpperCase();
  const mappedSelection = String(row["mapped_selection"] ?? "").trim().toUpperCase();
  if (!id || mappedMarket !== market || mappedSelection !== selection) return null;
  return {
    id,
    odds: row["odds"],
    provider: row["provider"],
    bookmaker: row["bookmaker"],
    phase: row["phase"],
    suspended: row["suspended"] === true || String(row["suspended"] ?? "").toLowerCase() === "true",
    mapped_market: mappedMarket,
    mapped_selection: mappedSelection,
    captured_at: row["captured_at"],
    provider_polled_at: row["provider_polled_at"],
    price_timestamp: row["price_timestamp"],
    ...(typeof row["source_quote_id"] === "string" ? { source_quote_id: row["source_quote_id"] } : {}),
    ...(row["record_kind"] === "BASELINE_CACHE" || row["record_kind"] === "LIVE_OBSERVATION"
      ? { record_kind: row["record_kind"] }
      : {}),
  };
}

/**
 * Select only from the confirmed quote snapshots captured by the completed scan.
 * The coupon writer never queries API-Football or the provider-odds D1 cache again.
 * When a complete option set exists, apply the coupon type's EV and odds floor to
 * those same-scan prices; a bounded/truncated set may still contribute any
 * individually verified captured alternatives, while the primary remains the
 * fallback when no captured alternative qualifies. The immutable first-quote audit lock is not changed.
 */
export function selectFreshDecisionQuoteForCoupon(
  prediction: CouponDecisionQuotePrediction,
  probabilityPercent: number,
  nowMs = Date.now(),
  minimumExpectedValue = 0.03,
  minimumOdds = 1,
  allowHistoricalPreMatch = false,
): CouponDecisionQuote | null {
  const coverage = readDecisionCoverage(prediction.data_coverage);
  if (!coverage) return null;

  const market = String(prediction.market ?? "").trim().toUpperCase();
  const selection = String(prediction.selection ?? "").trim().toUpperCase();
  if (!market || !selection) return null;
  const isGlobalLockedSnapshot = coverage["global_analysis_only"] === true ||
    String(coverage["global_analysis_only"] ?? "").toLowerCase() === "true";
  const useHistoricalPrematch = allowHistoricalPreMatch && !isGlobalLockedSnapshot;
  const hasHistoricalDecisionRecord = useHistoricalPrematch && (
    coverage["decision_quote_record_kind"] === "BASELINE_CACHE" ||
    coverage["decision_quote_record_kind"] === "LIVE_OBSERVATION"
  );

  const toResult = (
    selected: ProviderOddsQuote & { id: string },
    decidedAt: string,
  ): CouponDecisionQuote => ({
    id: String(selected.id),
    odds: Number(selected.odds),
    provider: String(selected.provider ?? ""),
    bookmaker: String(selected.bookmaker ?? ""),
    capturedAt: String(selected.captured_at ?? ""),
    providerPolledAt: String(selected.provider_polled_at ?? ""),
    priceTimestamp: String(selected.price_timestamp ?? ""),
    phase: String(selected.phase ?? ""),
    suspended: selected.suspended === true,
    decidedAt,
    ...(typeof (selected as Record<string, unknown>)["source_quote_id"] === "string"
      ? { sourceQuoteId: String((selected as Record<string, unknown>)["source_quote_id"]) }
      : {}),
    ...((selected as Record<string, unknown>)["record_kind"] === "BASELINE_CACHE" ||
        (selected as Record<string, unknown>)["record_kind"] === "LIVE_OBSERVATION"
      ? { recordKind: (selected as Record<string, unknown>)["record_kind"] as "BASELINE_CACHE" | "LIVE_OBSERVATION" }
      : {}),
  });

  // EUROPA can receive independently verified D1 price evidence after the
  // original full scan. Keep it separate from decision_quote_* so the first
  // scan's audit snapshot is never overwritten. Fresh cache quotes retain the
  // six-hour rule; immutable historical prematch observations may be older,
  // provided every source timestamp predates kickoff and remains verifiable.
  const retryQuoteStatus = String(coverage["coupon_retry_quote_status"] ?? "").toUpperCase();
  const retryOptionsForStatus = Array.isArray(coverage["coupon_retry_quote_options"])
    ? coverage["coupon_retry_quote_options"] as unknown[]
    : [];
  const hasImmutableHistoricalRetry = retryQuoteStatus === "CONFIRMED_PREMATCH" &&
    retryOptionsForStatus.some(option =>
      option && typeof option === "object" && !Array.isArray(option) &&
      ((option as Record<string, unknown>)["record_kind"] === "BASELINE_CACHE" ||
        (option as Record<string, unknown>)["record_kind"] === "LIVE_OBSERVATION"),
    );
  if (!isGlobalLockedSnapshot &&
      (retryQuoteStatus === "FRESH_CONFIRMED" || hasImmutableHistoricalRetry) &&
      String(coverage["coupon_retry_quote_market"] ?? "").trim().toUpperCase() === market &&
      String(coverage["coupon_retry_quote_selection"] ?? "").trim().toUpperCase() === selection &&
      String(coverage["coupon_retry_quote_source"] ?? "") === "D1_PROVIDER_ODDS_REFRESH_V1") {
    const checkedAt = String(coverage["coupon_retry_quote_checked_at"] ?? "").trim();
    const checkedMs = Date.parse(checkedAt);
    if (Number.isFinite(checkedMs) && checkedMs <= nowMs &&
        (useHistoricalPrematch || nowMs - checkedMs <= 6 * 60 * 60 * 1000)) {
      const retryOptions = Array.isArray(coverage["coupon_retry_quote_options"])
        ? coverage["coupon_retry_quote_options"] as unknown[]
        : [];
      const retryPrimary = toDecisionQuoteOption({
        id: coverage["coupon_retry_quote_id"],
        odds: coverage["coupon_retry_quote_odds"],
        provider: coverage["coupon_retry_quote_provider"],
        bookmaker: coverage["coupon_retry_quote_bookmaker"],
        phase: coverage["coupon_retry_quote_phase"],
        suspended: coverage["coupon_retry_quote_suspended"],
        mapped_market: market,
        mapped_selection: selection,
        captured_at: coverage["coupon_retry_quote_captured_at"],
        provider_polled_at: coverage["coupon_retry_quote_provider_polled_at"],
        price_timestamp: coverage["coupon_retry_quote_price_timestamp"],
      }, market, selection);
      const candidates = retryOptions
        .map((option) => toDecisionQuoteOption(option, market, selection))
        .filter((option): option is ProviderOddsQuote & { id: string; record_kind?: "BASELINE_CACHE" | "LIVE_OBSERVATION" } =>
          option !== null && isFreshDecisionQuoteForPrediction(
            option, prediction, nowMs, useHistoricalPrematch && Boolean(option.record_kind),
          ));
      if (retryPrimary && isFreshDecisionQuoteForPrediction(
            retryPrimary, prediction, nowMs, useHistoricalPrematch && Boolean(retryPrimary.record_kind),
          ) && !candidates.some((option) => option.id === retryPrimary.id)) {
        candidates.push(retryPrimary);
      }
      if (candidates.length) {
        const kickoffAt = String(prediction.kickoff_at ?? "").trim();
        const selected = useHistoricalPrematch && kickoffAt
          ? selectConfirmedPrematchProviderQuoteForExpectedValue(
              candidates, probabilityPercent, kickoffAt, minimumExpectedValue, minimumOdds, nowMs,
            )
          : selectFreshCouponQuoteForExpectedValue(
              candidates, probabilityPercent, nowMs, minimumExpectedValue, minimumOdds,
            );
        if (selected) return toResult(selected, checkedAt);
      }
    }
  }

  // The original completed-scan snapshot remains the only source for GLOBAL.
  // EUROPA falls back to it only when no valid, recent incremental D1 snapshot
  // is present. Never let a later quote rewrite the immutable first-quote lock.
  const decisionQuoteStatus = String(coverage["decision_quote_status"] ?? "").toUpperCase();
  if (!(decisionQuoteStatus === "FRESH_CONFIRMED" ||
        (hasHistoricalDecisionRecord && decisionQuoteStatus === "CONFIRMED_PREMATCH")) ||
      String(coverage["decision_quote_market"] ?? "").trim().toUpperCase() !== market ||
      String(coverage["decision_quote_selection"] ?? "").trim().toUpperCase() !== selection) {
    return null;
  }

  const id = String(coverage["decision_quote_id"] ?? "").trim();
  const provider = String(coverage["decision_quote_source"] ?? "").trim();
  const bookmaker = String(coverage["decision_quote_bookmaker"] ?? "").trim();
  const capturedAt = String(coverage["decision_quote_captured_at"] ?? "").trim();
  const decidedAt = String(coverage["decision_quote_decided_at"] ?? "").trim();
  const decidedMs = Date.parse(decidedAt);
  if (!Number.isFinite(decidedMs) || decidedMs > nowMs ||
      (!hasHistoricalDecisionRecord && !isGlobalLockedSnapshot && nowMs - decidedMs > 6 * 60 * 60 * 1000)) {
    return null;
  }

  const primary = id && provider && provider.toLowerCase() !== "manual"
    ? toDecisionQuoteOption({
        id,
        odds: coverage["decision_quote_odds"],
        provider,
        bookmaker,
        phase: coverage["decision_quote_phase"],
        suspended: coverage["decision_quote_suspended"],
        mapped_market: market,
        mapped_selection: selection,
        captured_at: capturedAt,
        provider_polled_at: coverage["decision_quote_provider_polled_at"],
        price_timestamp: coverage["decision_quote_price_timestamp"],
        source_quote_id: coverage["decision_quote_source_quote_id"],
        record_kind: coverage["decision_quote_record_kind"],
      }, market, selection)
    : null;
  const validGlobalLockedPrimary = isGlobalLockedSnapshot && primary &&
    Number.isFinite(Number(primary.odds)) && Number(primary.odds) > 1 &&
    String(primary.bookmaker ?? "").trim().length > 0 &&
    String(primary.provider ?? "").trim().length > 0 &&
    !/(tipsaudit|fair.?market|strikerapi)/i.test(String(primary.provider ?? "")) &&
    String(primary.phase ?? "").toLowerCase() === "prematch" &&
    primary.suspended === false &&
    [primary.captured_at, primary.provider_polled_at, primary.price_timestamp]
      .every(value => Number.isFinite(Date.parse(String(value ?? ""))) && Date.parse(String(value ?? "")) <= nowMs)
    ? primary : null;
  const freshPrimary = validGlobalLockedPrimary ??
    (primary && isFreshDecisionQuoteForPrediction(primary, prediction, nowMs,
      useHistoricalPrematch && Boolean(primary.record_kind)) ? primary : null);

  const rawOptions = Array.isArray(coverage["decision_quote_options"])
    ? coverage["decision_quote_options"] as unknown[]
    : [];
  const options = rawOptions
    .map((option) => toDecisionQuoteOption(option, market, selection))
    .filter((option): option is ProviderOddsQuote & { id: string } =>
      option !== null && (isGlobalLockedSnapshot
        ? String(option.phase ?? "").toLowerCase() === "prematch" && option.suspended === false &&
          String(option.bookmaker ?? "").trim().length > 0 && String(option.provider ?? "").trim().length > 0 &&
          !/(tipsaudit|fair.?market|strikerapi)/i.test(String(option.provider ?? "")) &&
          [option.captured_at, option.provider_polled_at, option.price_timestamp]
            .every(value => Number.isFinite(Date.parse(String(value ?? ""))) && Date.parse(String(value ?? "")) <= nowMs)
        : isFreshDecisionQuoteForPrediction(option, prediction, nowMs,
          useHistoricalPrematch && Boolean(option.record_kind))));
  let candidates: Array<ProviderOddsQuote & { id: string }>;
  if (isGlobalLockedSnapshot) {
    if (!validGlobalLockedPrimary) return null;
    candidates = [validGlobalLockedPrimary];
  } else {
    candidates = [...options];
    if (freshPrimary && !candidates.some((option) => option.id === freshPrimary.id)) {
      candidates.push(freshPrimary);
    }
  }
  if (!candidates.length) return null;
  const selected = isGlobalLockedSnapshot
    ? (() => {
        const locked = validGlobalLockedPrimary;
        if (!locked || !Number.isFinite(probabilityPercent) ||
            probabilityPercent <= 0 || probabilityPercent > 100) return null;
        const odds = Number(locked.odds);
        const ev = (probabilityPercent / 100) * odds - 1;
        if (!Number.isFinite(odds) || odds < minimumOdds ||
            !Number.isFinite(ev) || ev + Number.EPSILON < minimumExpectedValue) return null;
        return locked;
      })()
    : useHistoricalPrematch
      ? selectConfirmedPrematchProviderQuoteForExpectedValue(
          candidates, probabilityPercent, String(prediction.kickoff_at ?? ""), minimumExpectedValue, minimumOdds, nowMs,
        )
      : selectFreshCouponQuoteForExpectedValue(
          candidates,
          probabilityPercent,
          nowMs,
          minimumExpectedValue,
          minimumOdds,
        );
  if (!selected) return null;
  return toResult(selected, decidedAt);
}

/**
 * Select the newest usable provider quote from an owner/match/market/selection
 * scoped result set. D1 stores SQLite booleans as 0/1, so normalize suspension
 * explicitly before applying the shared provider validation policy.
 */
export function selectFreshCurrentCouponQuote<T extends ProviderOddsQuote>(
  rows: readonly T[],
  nowMs = Date.now(),
): T | null {
  const valid = rows
    .map((row) => ({
      ...row,
      suspended: !(row.suspended === false || Number(row.suspended) === 0),
    }) as T)
    .filter((row) => isFreshConfirmedProviderQuote(row, nowMs))
    .sort(compareProviderQuotes);

  return valid[0] ?? null;
}

/**
 * Select a current quote that passes the prediction's EV gate where possible.
 * A fresh preferred Bwin price is kept when it clears the gate; otherwise a
 * qualifying Belgian or other fallback quote can make the pick executable.
 */
export function selectFreshCouponQuoteForExpectedValue<T extends ProviderOddsQuote>(
  rows: readonly T[],
  probabilityPercent: number,
  nowMs = Date.now(),
  minimumExpectedValue = 0.03,
  minimumOdds = 1,
): T | null {
  const normalized = rows.map((row) => ({
    ...row,
    suspended: !(row.suspended === false || Number(row.suspended) === 0),
  }) as T);
  // MAIN has an independent 1.40 minimum. Apply that floor before bookmaker
  // preference so a lower Bwin quote cannot hide a valid Belgian/fallback price.
  // If no quote reaches the floor, retain the normal preferred quote so the
  // API can return the explicit MAIN_ODDS_BELOW_MINIMUM rejection.
  if (Number.isFinite(minimumOdds) && minimumOdds > 1) {
    const aboveFloor = normalized.filter((row) =>
      Number.isFinite(Number(row.odds)) && Number(row.odds) >= minimumOdds
    );
    const qualifyingQuote = selectProviderQuoteForMinimumExpectedValue(
      aboveFloor,
      probabilityPercent,
      minimumExpectedValue,
      nowMs,
    );
    if (qualifyingQuote) return qualifyingQuote;
  }
  return selectProviderQuoteForMinimumExpectedValue(normalized, probabilityPercent, minimumExpectedValue, nowMs);
}


export type CouponDecisionGroup = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA";

export interface FreshCouponDecisionAssessment {
  eligible: boolean;
  quote: CouponDecisionQuote | null;
  ev_percent: number | null;
  minimum_expected_value: number;
  minimum_odds: number;
  reason: "ELIGIBLE" | "PROBABILITY_BELOW_THRESHOLD" | "JACKPOT_PROBABILITY_TOO_LOW" |
    "NO_FRESH_DECISION_QUOTE" | "MAIN_ODDS_BELOW_MINIMUM" | "EXPECTED_VALUE_TOO_LOW";
}

/**
 * Mirrors the authoritative coupon writer's calibrated-probability, exact
 * same-scan quote, MAIN odds-floor and EV checks. This is a preflight only:
 * the server repeats every check before writing a coupon.
 */
export function assessFreshCouponDecisionCandidate(
  prediction: CouponDecisionQuotePrediction,
  probabilityPercent: number,
  couponType: CouponDecisionGroup,
  nowMs = Date.now(),
  allowHistoricalPreMatch = false,
): FreshCouponDecisionAssessment {
  const minimumExpectedValue = couponType === "JACKPOT" || couponType === "TADZIA" ? 0.05 : 0.03;
  const minimumOdds = couponType === "MAIN" ? 1.4 : 1;
  const probability = Number(probabilityPercent);
  if (!Number.isFinite(probability) || probability <= 65 || probability > 100) {
    return {
      eligible: false, quote: null, ev_percent: null, minimum_expected_value: minimumExpectedValue,
      minimum_odds: minimumOdds, reason: "PROBABILITY_BELOW_THRESHOLD",
    };
  }
  if (couponType === "JACKPOT" && probability < JACKPOT_MIN_LEG_PROBABILITY) {
    return {
      eligible: false, quote: null, ev_percent: null, minimum_expected_value: minimumExpectedValue,
      minimum_odds: minimumOdds, reason: "JACKPOT_PROBABILITY_TOO_LOW",
    };
  }
  // Separate missing/stale prices from fresh prices that fail the coupon EV
  // gate. A 0% diagnostic floor returns the best fresh quote even when no price
  // is +EV; final eligibility still uses the unchanged +3%/+5% policy below.
  const anyFreshQuote = selectFreshDecisionQuoteForCoupon(
    prediction, probability, nowMs, 0, 1, allowHistoricalPreMatch,
  );
  if (!anyFreshQuote) {
    return {
      eligible: false, quote: null, ev_percent: null, minimum_expected_value: minimumExpectedValue,
      minimum_odds: minimumOdds, reason: "NO_FRESH_DECISION_QUOTE",
    };
  }
  const quoteAtMinimumOdds = selectFreshDecisionQuoteForCoupon(
    prediction, probability, nowMs, 0, minimumOdds, allowHistoricalPreMatch,
  );
  if (couponType === "MAIN" && (!quoteAtMinimumOdds || Number(quoteAtMinimumOdds.odds) + Number.EPSILON < minimumOdds)) {
    const odds = Number(anyFreshQuote.odds);
    return {
      eligible: false, quote: anyFreshQuote, ev_percent: Number.isFinite(odds) ? (probability / 100 * odds - 1) * 100 : null,
      minimum_expected_value: minimumExpectedValue, minimum_odds: minimumOdds,
      reason: "MAIN_ODDS_BELOW_MINIMUM",
    };
  }
  const quote = selectFreshDecisionQuoteForCoupon(
    prediction, probability, nowMs, minimumExpectedValue, minimumOdds, allowHistoricalPreMatch,
  );
  if (!quote) {
    const odds = Number(quoteAtMinimumOdds?.odds ?? anyFreshQuote.odds);
    return {
      eligible: false, quote: quoteAtMinimumOdds ?? anyFreshQuote,
      ev_percent: Number.isFinite(odds) ? (probability / 100 * odds - 1) * 100 : null,
      minimum_expected_value: minimumExpectedValue, minimum_odds: minimumOdds,
      reason: "EXPECTED_VALUE_TOO_LOW",
    };
  }
  const odds = Number(quote.odds);
  const evPercent = Number.isFinite(odds) && odds > 1
    ? (probability / 100 * odds - 1) * 100
    : null;
  if (couponType === "MAIN" && !(odds + Number.EPSILON >= 1.4)) {
    return {
      eligible: false, quote, ev_percent: evPercent, minimum_expected_value: minimumExpectedValue,
      minimum_odds: minimumOdds, reason: "MAIN_ODDS_BELOW_MINIMUM",
    };
  }
  if (evPercent == null || !Number.isFinite(evPercent) ||
      (probability / 100) * odds - 1 + Number.EPSILON < minimumExpectedValue) {
    return {
      eligible: false, quote, ev_percent: evPercent, minimum_expected_value: minimumExpectedValue,
      minimum_odds: minimumOdds, reason: "EXPECTED_VALUE_TOO_LOW",
    };
  }
  return {
    eligible: true, quote, ev_percent: evPercent, minimum_expected_value: minimumExpectedValue,
    minimum_odds: minimumOdds, reason: "ELIGIBLE",
  };
}


/**
 * Scope-aware coupon preflight. EUROPA may use its last immutable, confirmed
 * pre-match observation even when it is older than the live-price window.
 * GLOBAL keeps its existing freshness/locked-snapshot policy unchanged.
 */
export function assessCouponDecisionCandidateForScope(
  prediction: CouponDecisionQuotePrediction,
  probabilityPercent: number,
  couponType: CouponDecisionGroup,
  nowMs: number,
  scope: "europe" | "global",
): FreshCouponDecisionAssessment {
  return assessFreshCouponDecisionCandidate(
    prediction,
    probabilityPercent,
    couponType,
    nowMs,
    scope === "europe",
  );
}
