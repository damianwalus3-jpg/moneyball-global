import { JACKPOT_MIN_LEG_PROBABILITY } from "./domain";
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
}

export interface CouponDecisionQuotePrediction {
  market: string;
  selection: string;
  data_coverage?: Record<string, unknown> | string | null;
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

function toDecisionQuoteOption(value: unknown, market: string, selection: string): (ProviderOddsQuote & { id: string }) | null {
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
): CouponDecisionQuote | null {
  const coverage = readDecisionCoverage(prediction.data_coverage);
  if (!coverage || String(coverage["decision_quote_status"] ?? "").toUpperCase() !== "FRESH_CONFIRMED") {
    return null;
  }

  const market = String(prediction.market ?? "").trim().toUpperCase();
  const selection = String(prediction.selection ?? "").trim().toUpperCase();
  if (!market || !selection ||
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
  const isGlobalLockedSnapshot = coverage["global_analysis_only"] === true ||
    String(coverage["global_analysis_only"] ?? "").toLowerCase() === "true";
  if (!Number.isFinite(decidedMs) || decidedMs > nowMs ||
      (!isGlobalLockedSnapshot && nowMs - decidedMs > 6 * 60 * 60 * 1000)) {
    return null;
  }

  // The chosen primary is stored separately from the capped alternatives list.
  // Validate it independently, but do not let an expired/invalid primary hide
  // another fresh captured option from the same completed scan.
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
      }, market, selection)
    : null;
  const validGlobalLockedPrimary = isGlobalLockedSnapshot && primary &&
    Number.isFinite(Number(primary.odds)) && Number(primary.odds) > 1 &&
    String(primary.bookmaker??"").trim().length>0 &&
    String(primary.provider??"").trim().length>0 &&
    !/(tipsaudit|fair.?market|strikerapi)/i.test(String(primary.provider??"")) &&
    String(primary.phase??"").toLowerCase()==="prematch" &&
    primary.suspended===false &&
    [primary.captured_at,primary.provider_polled_at,primary.price_timestamp]
      .every(value=>Number.isFinite(Date.parse(String(value??""))) && Date.parse(String(value??""))<=nowMs)
      ? primary : null;
  const freshPrimary = validGlobalLockedPrimary ??
    (primary && isFreshConfirmedProviderQuote(primary, nowMs) ? primary : null);

  const rawOptions = Array.isArray(coverage["decision_quote_options"])
    ? coverage["decision_quote_options"] as unknown[]
    : [];
  // Validate every stored member independently. The options array can be
  // truncated, so also include the separately persisted primary quote; it may
  // be the best quote even when it did not fit in the first 30 option slots.
  const options = rawOptions
    .map((option) => toDecisionQuoteOption(option, market, selection))
    .filter((option): option is ProviderOddsQuote & { id: string } =>
      option !== null && (isGlobalLockedSnapshot
        ? String(option.phase??"").toLowerCase()==="prematch" && option.suspended===false &&
          String(option.bookmaker??"").trim().length>0 && String(option.provider??"").trim().length>0 &&
          !/(tipsaudit|fair.?market|strikerapi)/i.test(String(option.provider??"")) &&
          [option.captured_at,option.provider_polled_at,option.price_timestamp]
            .every(value=>Number.isFinite(Date.parse(String(value??""))) && Date.parse(String(value??""))<=nowMs)
        : isFreshConfirmedProviderQuote(option, nowMs)));
  // GLOBAL's first confirmed primary snapshot is the permanent decision price.
  // Never let an option list refreshed by a later scan reprice the same fixture,
  // market and selection. If that original locked quote is missing or malformed,
  // fail closed instead of silently substituting another bookmaker/price.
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
    : selectFreshCouponQuoteForExpectedValue(
        candidates,
        probabilityPercent,
        nowMs,
        minimumExpectedValue,
        minimumOdds,
      );
  if (!selected) return null;

  return {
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
  };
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
    prediction, probability, nowMs, 0, 1,
  );
  if (!anyFreshQuote) {
    return {
      eligible: false, quote: null, ev_percent: null, minimum_expected_value: minimumExpectedValue,
      minimum_odds: minimumOdds, reason: "NO_FRESH_DECISION_QUOTE",
    };
  }
  const quoteAtMinimumOdds = selectFreshDecisionQuoteForCoupon(
    prediction, probability, nowMs, 0, minimumOdds,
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
    prediction, probability, nowMs, minimumExpectedValue, minimumOdds,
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
