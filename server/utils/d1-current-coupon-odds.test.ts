import { describe, expect, it } from "vitest";
import {
  selectFreshCurrentCouponQuote,
  selectFreshCouponQuoteForExpectedValue,
} from "./d1-current-coupon-odds";

const now = Date.parse("2026-12-18T10:00:00.000Z");
const fresh = {
  id: "quote-fresh",
  match_id: "match-1",
  odds: 2.1,
  bookmaker: "Bwin Belgium",
  provider: "API-Football",
  phase: "prematch",
  suspended: 0,
  mapped_market: "1X2",
  mapped_selection: "1",
  captured_at: "2026-12-18T09:55:00.000Z",
  provider_polled_at: "2026-12-18T09:55:00.000Z",
  price_timestamp: "2026-12-18T09:54:00.000Z",
};

describe("selectFreshCurrentCouponQuote", () => {
  it("prefers a fresh Bwin quote over a newer quote from another bookmaker", () => {
    const older = { ...fresh, id: "older", bookmaker: "Bwin", captured_at: "2026-12-18T09:40:00.000Z" };
    const newer = { ...fresh, id: "newer", bookmaker: "Bet365", captured_at: "2026-12-18T09:58:00.000Z" };
    expect(selectFreshCurrentCouponQuote([newer, older], now)?.id).toBe("older");
  });

  it("falls back to the configured Belgian books before other providers", () => {
    const unibet = { ...fresh, id: "unibet", bookmaker: "Unibet", captured_at: "2026-12-18T09:40:00.000Z" };
    const newerPinnacle = { ...fresh, id: "pinnacle", bookmaker: "Pinnacle", captured_at: "2026-12-18T09:58:00.000Z" };
    expect(selectFreshCurrentCouponQuote([newerPinnacle, unibet], now)?.id).toBe("unibet");
  });

  it("uses the highest price when preferred-tier quotes have the same timestamp", () => {
    const lower = { ...fresh, id: "lower", bookmaker: "Unibet", odds: 1.8 };
    const higher = { ...fresh, id: "higher", bookmaker: "Ladbrokes", odds: 1.9 };
    expect(selectFreshCurrentCouponQuote([lower, higher], now)?.id).toBe("higher");
  });

  it("chooses a Belgian current quote when Bwin no longer meets the +3% EV gate", () => {
    const bwin = { ...fresh, id: "bwin-low-ev", bookmaker: "Bwin Belgium", odds: 1.4 };
    const unibet = { ...fresh, id: "unibet-qualified", bookmaker: "Unibet", odds: 1.5 };
    const pinnacle = { ...fresh, id: "pinnacle-higher-ev", bookmaker: "Pinnacle", odds: 1.8 };
    expect(selectFreshCouponQuoteForExpectedValue([bwin, pinnacle, unibet], 70, now)?.id)
      .toBe("unibet-qualified");
  });

  it("prefers an eligible bookmaker quote at or above the MAIN 1.40 floor over a shorter Bwin quote", () => {
    const bwin = { ...fresh, id: "bwin-below-main-floor", bookmaker: "Bwin Belgium", odds: 1.32 };
    const unibet = { ...fresh, id: "unibet-main-floor", bookmaker: "Unibet", odds: 1.5 };
    const pinnacle = { ...fresh, id: "pinnacle-main-floor", bookmaker: "Pinnacle", odds: 1.8 };
    expect(selectFreshCouponQuoteForExpectedValue([bwin, pinnacle, unibet], 70, now, 0.03, 1.4)?.id)
      .toBe("unibet-main-floor");
  });

  it("keeps the preferred current quote when every bookmaker is below the MAIN floor for an explicit rejection", () => {
    const bwin = { ...fresh, id: "bwin-below-floor-only", bookmaker: "Bwin Belgium", odds: 1.32 };
    const unibet = { ...fresh, id: "unibet-below-floor-only", bookmaker: "Unibet", odds: 1.38 };
    expect(selectFreshCouponQuoteForExpectedValue([unibet, bwin], 70, now, 0.03, 1.4)?.id)
      .toBe("bwin-below-floor-only");
  });

  it("supports a stricter +5% EV threshold for Kupony Tadzia", () => {
    const bwin = { ...fresh, id: "bwin-below-five", bookmaker: "Bwin", odds: 1.48 };
    const unibet = { ...fresh, id: "unibet-five-plus", bookmaker: "Unibet", odds: 1.51 };
    const pinnacle = { ...fresh, id: "pinnacle-high", bookmaker: "Pinnacle", odds: 1.8 };
    expect(selectFreshCouponQuoteForExpectedValue([bwin, pinnacle, unibet], 70, now, 0.05)?.id)
      .toBe("unibet-five-plus");
  });

  it("keeps Bwin when its current price clears +3% despite a higher fallback price", () => {
    const bwin = { ...fresh, id: "bwin-qualified", bookmaker: "Bwin", odds: 1.6 };
    const unibet = { ...fresh, id: "unibet-higher", bookmaker: "Unibet", odds: 1.9 };
    expect(selectFreshCouponQuoteForExpectedValue([unibet, bwin], 70, now)?.id)
      .toBe("bwin-qualified");
  });

  it("retains the preferred fresh price for a transparent rejection when no price clears EV", () => {
    const bwin = { ...fresh, id: "bwin-no-value", bookmaker: "Bwin", odds: 1.2 };
    const unibet = { ...fresh, id: "unibet-no-value", bookmaker: "Unibet", odds: 1.25 };
    expect(selectFreshCouponQuoteForExpectedValue([unibet, bwin], 70, now)?.id)
      .toBe("bwin-no-value");
  });

  it("does not mistake stale, future, suspended, fair-market or incomplete quotes for current prices", () => {
    const stale = {
      ...fresh,
      captured_at: "2026-12-18T03:59:00.000Z",
      provider_polled_at: "2026-12-18T03:59:00.000Z",
      price_timestamp: "2026-12-18T03:58:00.000Z",
    };
    const future = { ...fresh, captured_at: "2026-12-18T10:01:00.000Z" };
    const suspended = { ...fresh, suspended: 1 };
    const fairMarket = { ...fresh, provider: "TipsAudit fair market" };
    const missingBookmaker = { ...fresh, bookmaker: "" };
    const missingPriceTime = { ...fresh, price_timestamp: null };

    expect(selectFreshCurrentCouponQuote(
      [stale, future, suspended, fairMarket, missingBookmaker, missingPriceTime],
      now,
    )).toBeNull();
  });

  it("normalizes the D1 integer zero as an unsuspended quote", () => {
    expect(selectFreshCurrentCouponQuote([{ ...fresh, suspended: 0 }], now)?.odds).toBe(2.1);
  });

  it("rejects a future provider poll or price timestamp", () => {
    const futurePoll = { ...fresh, provider_polled_at: "2026-12-18T10:01:00.000Z" };
    const futurePrice = { ...fresh, price_timestamp: "2026-12-18T10:01:00.000Z" };
    expect(selectFreshCurrentCouponQuote([futurePoll, futurePrice], now)).toBeNull();
  });
});
