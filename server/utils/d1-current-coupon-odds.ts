import {
  compareProviderQuotes,
  isFreshConfirmedProviderQuote,
  selectProviderQuoteForMinimumExpectedValue,
  type ProviderOddsQuote,
} from "../../supabase/functions/_shared/provider-odds-validation";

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
): T | null {
  const normalized = rows.map((row) => ({
    ...row,
    suspended: !(row.suspended === false || Number(row.suspended) === 0),
  }) as T);
  return selectProviderQuoteForMinimumExpectedValue(normalized, probabilityPercent, minimumExpectedValue, nowMs);
}
