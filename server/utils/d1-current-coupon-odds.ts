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
  decidedAt: string;
}

export interface CouponDecisionQuotePrediction {
  market: string;
  selection: string;
  data_coverage: Record<string, unknown> | string | null;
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

/**
 * Return the exact quote snapshot already used by the completed model scan.
 * Coupon creation must not select a different/latest quote from the provider
 * cache: the scan decision, EV check and saved coupon leg must share one price.
 *
 * The snapshot is eligible only while the original scan decision and the
 * provider observation are still fresh. A later scan can create a new decision
 * snapshot without mutating the prediction's immutable first-quote audit lock.
 */
export function selectFreshDecisionQuoteForCoupon(
  prediction: CouponDecisionQuotePrediction,
  nowMs = Date.now(),
): CouponDecisionQuote | null {
  const coverage = readDecisionCoverage(prediction.data_coverage);
  if (!coverage) return null;
  if (String(coverage["decision_quote_status"] ?? "").toUpperCase() !== "FRESH_CONFIRMED") {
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
  if (!id || !Number.isFinite(decidedMs) || decidedMs > nowMs || nowMs - decidedMs > 6 * 60 * 60 * 1000 ||
      provider.toLowerCase() === "manual") {
    return null;
  }

  const quote = {
    odds: coverage["decision_quote_odds"],
    provider,
    bookmaker,
    phase: coverage["decision_quote_phase"],
    suspended: coverage["decision_quote_suspended"] === true ||
      String(coverage["decision_quote_suspended"] ?? "").toLowerCase() === "true",
    mapped_market: market,
    mapped_selection: selection,
    captured_at: capturedAt,
    provider_polled_at: coverage["decision_quote_provider_polled_at"],
    price_timestamp: coverage["decision_quote_price_timestamp"],
  };
  if (!isFreshConfirmedProviderQuote(quote, nowMs)) return null;

  return {
    id,
    odds: Number(quote.odds),
    provider,
    bookmaker,
    capturedAt,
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
