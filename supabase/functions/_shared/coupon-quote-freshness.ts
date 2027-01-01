import {
  compareProviderQuotes,
  isFreshConfirmedProviderQuote,
  type ProviderOddsQuote,
} from "./provider-odds-validation";

export const COUPON_QUOTE_FRESHNESS_POLICY = {
  far_from_kickoff_hours: 6,
  within_six_hours_minutes: 30,
  within_ninety_minutes_minutes: 10,
  within_fifteen_minutes_minutes: 5,
} as const;

/** A stricter freshness window is applied as kickoff approaches. */
export function maximumCouponQuoteAgeMs(kickoffAt: string, nowMs = Date.now()): number {
  const kickoffMs = Date.parse(kickoffAt);
  if (!Number.isFinite(kickoffMs) || kickoffMs <= nowMs) return 0;
  const minutesToKickoff = (kickoffMs - nowMs) / 60_000;
  if (minutesToKickoff <= 15) return COUPON_QUOTE_FRESHNESS_POLICY.within_fifteen_minutes_minutes * 60_000;
  if (minutesToKickoff <= 90) return COUPON_QUOTE_FRESHNESS_POLICY.within_ninety_minutes_minutes * 60_000;
  if (minutesToKickoff <= 360) return COUPON_QUOTE_FRESHNESS_POLICY.within_six_hours_minutes * 60_000;
  return COUPON_QUOTE_FRESHNESS_POLICY.far_from_kickoff_hours * 60 * 60_000;
}

/**
 * Requires the same confirmed, prematch and unsuspended status as the common
 * odds validator, then applies a time-to-kickoff freshness window to capture
 * and provider-poll times. Most providers must also have a fresh price-change
 * timestamp; OddsPapi is exempt from that last-age rule because it exposes the
 * last price-change timestamp separately from a fresh current poll.
 */
export function isFreshCouponQuoteForKickoff(
  quote: ProviderOddsQuote,
  kickoffAt: string,
  nowMs = Date.now(),
): boolean {
  if (!isFreshConfirmedProviderQuote(quote, nowMs)) return false;
  const maxAgeMs = maximumCouponQuoteAgeMs(kickoffAt, nowMs);
  if (maxAgeMs <= 0) return false;
  const capturedAt = Date.parse(String(quote.captured_at ?? ""));
  const polledAt = Date.parse(String(quote.provider_polled_at ?? ""));
  if (![capturedAt, polledAt].every(value =>
    Number.isFinite(value) && value <= nowMs && nowMs - value <= maxAgeMs
  )) return false;
  if (String(quote.provider ?? "").trim().toLowerCase() !== "oddspapi") {
    const priceAt = Date.parse(String(quote.price_timestamp ?? ""));
    if (!Number.isFinite(priceAt) || priceAt > nowMs || nowMs - priceAt > maxAgeMs) return false;
  }
  return true;
}

function hasNamedBookmaker(value: unknown): boolean {
  const name = String(value ?? "").trim();
  return name.length > 0 && !/^(unknown|n\/a|none|null)$/i.test(name);
}

/**
 * Accept the latest stored bookmaker observation for a future fixture without
 * imposing an age limit. This is intentionally NOT a claim that the bookmaker
 * still offers the price now: it proves that the exact market/selection was
 * observed as a named, unsuspended pre-match quote before kickoff.
 *
 * Capture, provider-poll and last-price timestamps must all be real, non-future
 * values and must predate the match. The market mapping and source restrictions
 * remain identical to the fresh-price validator.
 */
export function isConfirmedPrematchProviderQuoteForKickoff(
  quote: ProviderOddsQuote,
  kickoffAt: string,
  nowMs = Date.now(),
): boolean {
  const kickoffMs = Date.parse(kickoffAt);
  const provider = String(quote.provider ?? "").trim();
  const market = String(quote.mapped_market ?? "").trim().toUpperCase();
  const selection = String(quote.mapped_selection ?? "").trim();
  const timestamps = [
    Date.parse(String(quote.captured_at ?? "")),
    Date.parse(String(quote.provider_polled_at ?? "")),
    Date.parse(String(quote.price_timestamp ?? "")),
  ];
  const capturedAt = timestamps[0];
  return Number.isFinite(kickoffMs) && kickoffMs > nowMs &&
    Number.isFinite(Number(quote.odds)) && Number(quote.odds) > 1 &&
    hasNamedBookmaker(quote.bookmaker) &&
    provider.length > 0 && !/(tipsaudit|fair.?market|fair.?odds|strikerapi)/i.test(provider) &&
    String(quote.phase ?? "").trim().toLowerCase() === "prematch" &&
    quote.suspended === false &&
    ["1X2", "DOUBLE_CHANCE", "GOALS"].includes(market) &&
    selection.length > 0 &&
    timestamps.every(timestamp =>
      Number.isFinite(timestamp) && timestamp <= nowMs && timestamp < kickoffMs
    ) &&
    // The provider poll and the price observation must have existed by the
    // time Moneyball captured this immutable history row.
    timestamps[1] <= capturedAt && timestamps[2] <= capturedAt;
}

/**
/**
 * Select from the last confirmed pre-match observation per bookmaker for this
 * exact fixture. No age cutoff is applied; every observation must still predate
 * kickoff and have valid, non-future timestamps. Existing probability, EV and
 * market-specific minimum-odds rules remain unchanged.
 */
export function selectConfirmedPrematchProviderQuoteForExpectedValue<T extends ProviderOddsQuote>(
  rows: readonly T[],
  probabilityPercent: number,
  kickoffAt: string,
  minimumExpectedValue = 0.03,
  minimumOdds = 1,
  nowMs = Date.now(),
): T | null {
  if (!Number.isFinite(probabilityPercent) || probabilityPercent <= 0 ||
      probabilityPercent > 100 || !Number.isFinite(minimumExpectedValue) ||
      minimumExpectedValue < 0 || !Number.isFinite(minimumOdds) || minimumOdds < 1) return null;
  const valid = rows.filter((quote) =>
    isConfirmedPrematchProviderQuoteForKickoff(quote, kickoffAt, nowMs),
  );
  const aboveOddsFloor = valid.filter((quote) => Number(quote.odds) + Number.EPSILON >= minimumOdds);
  const aboveEvFloor = aboveOddsFloor.filter((quote) =>
    (probabilityPercent / 100) * Number(quote.odds) - 1 + Number.EPSILON >= minimumExpectedValue,
  );
  // Prefer an observation whose saved price clears the unchanged financial
  // gates. When none does, retain the newest valid price for explicit rejection
  // diagnostics rather than pretending the market has no odds at all.
  const pool = aboveEvFloor.length
    ? aboveEvFloor
    : aboveOddsFloor.length
      ? aboveOddsFloor
      : valid;
  pool.sort((left, right) => {
    const leftAt = Date.parse(String(left.captured_at ?? ""));
    const rightAt = Date.parse(String(right.captured_at ?? ""));
    const leftMs = Number.isFinite(leftAt) ? leftAt : 0;
    const rightMs = Number.isFinite(rightAt) ? rightAt : 0;
    return rightMs - leftMs || compareProviderQuotes(left, right);
  });
  return pool[0] ?? null;
}

 * Manual odds have no provider poll/history row. A saved manual price is
 * accepted for EUROPA when its source URL, bookmaker and pre-match capture are
 * valid and the capture predates kickoff. No six-hour cutoff is applied.
 */
export function isConfirmedPrematchManualQuoteForKickoff(
  odds: unknown,
  coverage: Record<string, unknown> | null | undefined,
  kickoffAt: string,
  nowMs = Date.now(),
): boolean {
  const kickoffMs = Date.parse(kickoffAt);
  const numericOdds = Number(odds);
  const capturedAt = Date.parse(String(coverage?.["odds_captured_at"] ?? ""));
  const sourceUrl = String(coverage?.["odds_source_url"] ?? "").trim();
  const suspendedValue = coverage?.["odds_suspended"];
  const suspended = suspendedValue === true || Number(suspendedValue) === 1 ||
    String(suspendedValue ?? "").toLowerCase() === "true";
  return Number.isFinite(kickoffMs) && kickoffMs > nowMs &&
    Number.isFinite(numericOdds) && numericOdds > 1 &&
    String(coverage?.["odds_source"] ?? "").trim().toLowerCase() === "manual" &&
    hasNamedBookmaker(coverage?.["odds_bookmaker"]) &&
    /^https?:\/\/[^\s]+$/i.test(sourceUrl) &&
    String(coverage?.["odds_status"] ?? "").toUpperCase() === "CONFIRMED" &&
    String(coverage?.["odds_phase"] ?? "").trim().toLowerCase() === "prematch" &&
    !suspended &&
    Number.isFinite(capturedAt) && capturedAt <= nowMs && capturedAt < kickoffMs;
}

/** Manual quotes use their captured timestamp because they have no provider poll record. */
export function isFreshManualCouponQuoteForKickoff(
  capturedAtValue: unknown,
  kickoffAt: string,
  nowMs = Date.now(),
): boolean {
  const maxAgeMs = maximumCouponQuoteAgeMs(kickoffAt, nowMs);
  const capturedAt = Date.parse(String(capturedAtValue ?? ""));
  return maxAgeMs > 0 && Number.isFinite(capturedAt) &&
    capturedAt <= nowMs && nowMs - capturedAt <= maxAgeMs;
}
