import {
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
