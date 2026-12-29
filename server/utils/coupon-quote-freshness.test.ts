import { describe, expect, it } from "vitest";
import { maximumCouponQuoteAgeMs, isFreshCouponQuoteForKickoff } from "../../supabase/functions/_shared/coupon-quote-freshness";
import type { ProviderOddsQuote } from "../../supabase/functions/_shared/provider-odds-validation";

const now = Date.parse("2026-12-28T12:00:00.000Z");
function quote(capturedOffsetMinutes = 0, provider = "API-Football"): ProviderOddsQuote {
  const timestamp = new Date(now - capturedOffsetMinutes * 60_000).toISOString();
  return {
    odds: 1.8,
    provider,
    bookmaker: "Bwin Belgium",
    phase: "prematch",
    suspended: false,
    mapped_market: "1X2",
    mapped_selection: "1",
    captured_at: timestamp,
    provider_polled_at: timestamp,
    price_timestamp: timestamp,
  };
}

describe("dynamic coupon quote freshness", () => {
  it("uses 6h far away, then tightens to 30m, 10m and 5m near kickoff", () => {
    expect(maximumCouponQuoteAgeMs("2026-12-29T12:00:00.000Z", now)).toBe(6 * 60 * 60_000);
    expect(maximumCouponQuoteAgeMs("2026-12-28T17:00:00.000Z", now)).toBe(30 * 60_000);
    expect(maximumCouponQuoteAgeMs("2026-12-28T13:00:00.000Z", now)).toBe(10 * 60_000);
    expect(maximumCouponQuoteAgeMs("2026-12-28T12:10:00.000Z", now)).toBe(5 * 60_000);
  });

  it("rejects a 20-minute-old quote when kickoff is 45 minutes away", () => {
    expect(isFreshCouponQuoteForKickoff(quote(20), "2026-12-28T12:45:00.000Z", now)).toBe(false);
  });

  it("accepts a 4-minute-old quote in the final 15 minutes", () => {
    expect(isFreshCouponQuoteForKickoff(quote(4), "2026-12-28T12:10:00.000Z", now)).toBe(true);
  });

  it("does not apply the provider price-change age cap to OddsPapi, but still requires a recent poll", () => {
    const row = { ...quote(2, "OddsPapi"), price_timestamp: "2026-12-20T12:00:00.000Z" };
    expect(isFreshCouponQuoteForKickoff(row, "2026-12-28T12:10:00.000Z", now)).toBe(true);
    expect(isFreshCouponQuoteForKickoff({ ...row, provider_polled_at: "2026-12-28T11:50:00.000Z" }, "2026-12-28T12:10:00.000Z", now)).toBe(false);
  });
});
