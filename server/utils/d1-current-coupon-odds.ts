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
 * those same-scan prices; a truncated legacy set falls back to the scan's primary
 * decision quote. The immutable first-quote audit lock is not changed.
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
  if (!id || !Number.isFinite(decidedMs) || decidedMs > nowMs || nowMs - decidedMs > 6 * 60 * 60 * 1000 ||
      provider.toLowerCase() === "manual") {
    return null;
  }

  const primary = toDecisionQuoteOption({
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
  }, market, selection);
  if (!primary || !isFreshConfirmedProviderQuote(primary, nowMs)) return null;

  const optionsComplete = coverage["decision_quote_options_complete"] === true ||
    String(coverage["decision_quote_options_complete"] ?? "").toLowerCase() === "true";
  const rawOptions = Array.isArray(coverage["decision_quote_options"])
    ? coverage["decision_quote_options"] as unknown[]
    : [];
  // Even when the provider returned more alternatives than the bounded snapshot
  // can retain, every stored option is still individually captured scan evidence.
  // Use a qualifying quote from that verified subset rather than discarding all
  // alternatives and falling back to a shorter primary price. Completeness only
  // tells us whether the subset is exhaustive; it does not invalidate its members.
  const options = rawOptions
    .map((option) => toDecisionQuoteOption(option, market, selection))
    .filter((option): option is ProviderOddsQuote & { id: string } =>
      option !== null && isFreshConfirmedProviderQuote(option, nowMs));
  const selected = options.length
    ? selectFreshCouponQuoteForExpectedValue(options, probabilityPercent, nowMs, minimumExpectedValue, minimumOdds)
    : primary;
  if (!selected) return null;

  return {
    id: String(selected.id),
    odds: Number(selected.odds),
    provider: String(selected.provider ?? ""),
    bookmaker: String(selected.bookmaker ?? ""),
    capturedAt: String(selected.captured_at ?? ""),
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
