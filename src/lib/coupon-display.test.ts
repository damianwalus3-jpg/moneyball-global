import { describe, expect, it } from "vitest";
import { formatCouponSelection, getCouponDisplayTotals } from "./coupon-display";
import type { Coupon } from "./types";

const coupon = (overrides: Partial<Coupon> = {}) => ({
  combined_odds: null,
  total_odds: null,
  stake: 5,
  potential_return: null,
  target_legs: 3 as const,
  ...overrides,
}) as Pick<Coupon, "combined_odds" | "total_odds" | "stake" | "potential_return" | "target_legs">;

describe("coupon display totals", () => {
  it("keeps unavailable prices and returns blank instead of displaying false zeroes", () => {
    expect(getCouponDisplayTotals(coupon(), [
      { odds: null, prediction_odds: null },
      { odds: null, prediction_odds: null },
      { odds: null, prediction_odds: null },
    ])).toEqual({
      stake: 5,
      combinedOdds: null,
      grossReturn: null,
      netProfit: null,
    });
  });

  it("calculates combined odds and gross/net return from all three real leg prices", () => {
    expect(getCouponDisplayTotals(coupon(), [
      { odds: 1.8 },
      { odds: null, prediction_odds: 1.6 },
      { odds: 2.1 },
    ])).toEqual({
      stake: 5,
      combinedOdds: 6.048,
      grossReturn: 30.24,
      netProfit: 25.24,
    });
  });

  it("prefers immutable stored coupon prices and return over later prediction values", () => {
    expect(getCouponDisplayTotals(coupon({
      combined_odds: 4.5,
      potential_return: 22.5,
    }), [
      { odds: 1.2 },
      { odds: 1.2 },
      { odds: 1.2 },
    ])).toEqual({
      stake: 5,
      combinedOdds: 4.5,
      grossReturn: 22.5,
      netProfit: 17.5,
    });
  });

  it("recalculates JACKPOT AKO and return from every variable leg, ignoring stale parent totals", () => {
    expect(getCouponDisplayTotals(coupon({
      coupon_type: "JACKPOT",
      target_legs: 3,
      combined_odds: 2.8,
      total_odds: 2.8,
      potential_return: 14,
    }), [
      { odds: 1.5 },
      { odds: 1.6 },
      { odds: 1.4 },
      { odds: 1.25 },
    ])).toEqual({
      stake: 5,
      combinedOdds: 4.2,
      grossReturn: 21,
      netProfit: 16,
    });
  });

  it("does not calculate totals from an incomplete set of legs", () => {
    expect(getCouponDisplayTotals(coupon(), [
      { odds: 1.8 },
      { odds: null },
    ])).toMatchObject({
      combinedOdds: null,
      grossReturn: null,
      netProfit: null,
    });
  });
});


describe("coupon selected type labels", () => {
  it("shows a clear Double Chance label for both canonical and legacy market values", () => {
    expect(formatCouponSelection("DOUBLE_CHANCE", "X2")).toBe("X2 · podwójna szansa");
    expect(formatCouponSelection("DC", "1X")).toBe("1X · podwójna szansa");
  });

  it("formats 1X2 and goal-market selections without losing the saved pick", () => {
    expect(formatCouponSelection("1X2", "1")).toBe("1 · wynik 1X2");
    expect(formatCouponSelection("GOALS", "OVER_2.5")).toBe("Over 2.5");
    expect(formatCouponSelection("GOALS", "BTTS_YES")).toBe("Obie strzelą: TAK");
  });
});
