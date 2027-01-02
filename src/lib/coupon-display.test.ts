import { describe, expect, it } from "vitest";
import { couponLegExpectedValuePercent, formatCouponSelection, getCouponCancellationActionLabel, getCouponDisplayTotals, getCouponOddsIntegrity, isPaperCouponSource, parseCouponCurrentOddsEvidence } from "./coupon-display";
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
      { odds: null, saved_quote_odds: null },
      { odds: null, saved_quote_odds: null },
      { odds: null, saved_quote_odds: null },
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
      { odds: 1.6 },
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

  it("shows the single saved MAIN price as its AKO", () => {
    expect(getCouponDisplayTotals(coupon({
      coupon_type: "MAIN",
      target_legs: 1,
    }), [
      { odds: 1.68 },
    ])).toMatchObject({
      combinedOdds: 1.68,
      grossReturn: 8.4,
      netProfit: 3.4,
    });
  });

  it("does not present a two-leg JACKPOT as a complete coupon", () => {
    expect(getCouponDisplayTotals(coupon({
      coupon_type: "JACKPOT",
      target_legs: 3,
      combined_odds: 2.24,
      potential_return: 11.2,
    }), [
      { odds: 1.4 },
      { odds: 1.6 },
    ], 2)).toMatchObject({
      combinedOdds: null,
      grossReturn: null,
      netProfit: null,
    });
    expect(getCouponOddsIntegrity(coupon({
      coupon_type: "JACKPOT",
      target_legs: 3,
      combined_odds: 2.24,
    }), [
      { odds: 1.4 },
      { odds: 1.6 },
    ], 2)).toMatchObject({
      calculatedCombinedOdds: null,
      verificationUnavailable: true,
      hasMismatch: false,
    });
  });

  it("calculates JACKPOT AKO from every saved leg, including variable leg counts", () => {
    expect(getCouponDisplayTotals(coupon({
      coupon_type: "JACKPOT",
      target_legs: 3,
    }), [
      { odds: 1.25 },
      { odds: 1.4 },
      { odds: 1.6 },
      { odds: 1.3 },
    ])).toMatchObject({
      combinedOdds: 3.64,
      grossReturn: 18.2,
      netProfit: 13.2,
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


describe("coupon current-odds evidence", () => {
  it("reads the stored coupon price source separately from the prediction snapshot", () => {
    const notes = "Automatyczny pakiet | CURRENT_ODDS_SNAPSHOT_V1:" + JSON.stringify([
      {
        match_id: "match-1",
        odds: 1.92,
        provider: "API-Football",
        bookmaker: "Bet365",
        captured_at: "2026-12-18T09:55:00.000Z",
      },
    ]);
    expect(parseCouponCurrentOddsEvidence(notes)).toEqual([{
      match_id: "match-1",
      odds: 1.92,
      provider: "API-Football",
      bookmaker: "Bet365",
      captured_at: "2026-12-18T09:55:00.000Z",
    }]);
  });

  it("preserves historical quote policy and observation provenance for transparent coupon display", () => {
    const notes = "MONEYBALL | CURRENT_ODDS_SNAPSHOT_V1:" + JSON.stringify([{
      match_id: "match-historical",
      odds: 1.84,
      provider: "API-Football",
      bookmaker: "Bwin Belgium",
      captured_at: "2026-12-29T03:55:00.000Z",
      source_quote_id: "provider-source-quote",
      observation_id: "history-observation",
      record_kind: "LIVE_OBSERVATION",
      quote_policy: "LATEST_CONFIRMED_PREMATCH_IMMUTABLE",
    }]);
    expect(parseCouponCurrentOddsEvidence(notes)).toEqual([{
      match_id: "match-historical",
      odds: 1.84,
      provider: "API-Football",
      bookmaker: "Bwin Belgium",
      captured_at: "2026-12-29T03:55:00.000Z",
      source_quote_id: "provider-source-quote",
      observation_id: "history-observation",
      record_kind: "LIVE_OBSERVATION",
      quote_policy: "LATEST_CONFIRMED_PREMATCH_IMMUTABLE",
    }]);
  });

  it("ignores legacy notes and malformed or incomplete evidence", () => {
    expect(parseCouponCurrentOddsEvidence("old coupon notes")).toEqual([]);
    expect(parseCouponCurrentOddsEvidence("CURRENT_ODDS_SNAPSHOT_V1:not-json")).toEqual([]);
    expect(parseCouponCurrentOddsEvidence("CURRENT_ODDS_SNAPSHOT_V1:" + JSON.stringify([
      { match_id: "missing-bookmaker", odds: 1.9, provider: "API-Football", captured_at: "2026-12-18T09:55:00.000Z" },
      { match_id: "invalid-price", odds: 1, provider: "API-Football", bookmaker: "Bet365", captured_at: "2026-12-18T09:55:00.000Z" },
    ]))).toEqual([]);
  });
});


describe("coupon odds integrity", () => {
  it("accepts a stored AKO that matches the actual three leg prices", () => {
    expect(getCouponOddsIntegrity(coupon({
      combined_odds: 3.07,
      total_odds: 3.07,
    }), [
      { odds: 1.3 },
      { odds: 1.34 },
      { odds: 1.76 },
    ])).toEqual({
      storedCombinedOdds: 3.07,
      calculatedCombinedOdds: 3.066,
      hasMismatch: false,
      verificationUnavailable: false,
    });
  });

  it("flags a stored AKO that does not match the saved leg prices", () => {
    expect(getCouponOddsIntegrity(coupon({
      combined_odds: 2.08,
      total_odds: 2.08,
    }), [
      { odds: 1.3 },
      { odds: 1.34 },
      { odds: 1.76 },
    ])).toEqual({
      storedCombinedOdds: 2.08,
      calculatedCombinedOdds: 3.066,
      hasMismatch: true,
      verificationUnavailable: false,
    });
  });

  it("does not claim integrity when a leg price is unavailable", () => {
    expect(getCouponOddsIntegrity(coupon({ combined_odds: 2.08 }), [
      { odds: 1.3 },
      { odds: null },
      { odds: 1.76 },
    ])).toEqual({
      storedCombinedOdds: 2.08,
      calculatedCombinedOdds: null,
      hasMismatch: false,
      verificationUnavailable: true,
    });
  });

  it("does not use a historical prediction price when the coupon has no saved leg quote", () => {
    expect(getCouponDisplayTotals(coupon(), [
      { odds: null, saved_quote_odds: null },
      { odds: null, saved_quote_odds: null },
      { odds: null, saved_quote_odds: null },
    ])).toMatchObject({
      combinedOdds: null,
      grossReturn: null,
      netProfit: null,
    });
    expect(getCouponOddsIntegrity(coupon({ combined_odds: 2.4 }), [
      { odds: null },
      { odds: null },
      { odds: null },
    ])).toMatchObject({
      calculatedCombinedOdds: null,
      verificationUnavailable: true,
      hasMismatch: false,
    });
  });

  it("uses the immutable quote snapshot only as a fallback for a missing coupon-leg price", () => {
    expect(getCouponDisplayTotals(coupon(), [
      { odds: 1.3, saved_quote_odds: 1.3 },
      { odds: null, saved_quote_odds: 1.4 },
      { odds: 1.5, saved_quote_odds: 1.5 },
    ])).toMatchObject({ combinedOdds: 2.73, grossReturn: 13.65, netProfit: 8.65 });
    expect(getCouponOddsIntegrity(coupon({ combined_odds: 2.73 }), [
      { odds: 1.3, saved_quote_odds: 1.3 },
      { odds: null, saved_quote_odds: 1.4 },
      { odds: 1.5, saved_quote_odds: 1.5 },
    ])).toMatchObject({
      calculatedCombinedOdds: 2.73,
      hasMismatch: false,
      verificationUnavailable: false,
    });
  });

  it("flags a mismatch between the coupon-leg price and its immutable quote evidence", () => {
    expect(getCouponOddsIntegrity(coupon({ combined_odds: 2.73 }), [
      { odds: 1.3, saved_quote_odds: 1.3 },
      { odds: 1.45, saved_quote_odds: 1.4 },
      { odds: 1.5, saved_quote_odds: 1.5 },
    ])).toMatchObject({ hasMismatch: true });
  });

  it("calculates EV from the exact probability and saved coupon-leg price", () => {
    expect(couponLegExpectedValuePercent(85, 1.24)).toBe(5.4);
    expect(couponLegExpectedValuePercent(70, 1.24)).toBe(-13.2);
    expect(couponLegExpectedValuePercent(null, 1.5)).toBeNull();
    expect(couponLegExpectedValuePercent(70, null)).toBeNull();
  });
});


describe("PAPER coupon history actions", () => {
  it("recognizes outcome-only PAPER sources without treating MODEL or USER as paper", () => {
    expect(isPaperCouponSource("PAPER")).toBe(true);
    expect(isPaperCouponSource(" paper ")).toBe(true);
    expect(isPaperCouponSource("MODEL")).toBe(false);
    expect(isPaperCouponSource("USER")).toBe(false);
    expect(isPaperCouponSource(null)).toBe(false);
  });

  it("offers tracking cancellation, never a stake-refund action, for PAPER coupons", () => {
    expect(getCouponCancellationActionLabel("PAPER")).toBe("Zakończ śledzenie");
    expect(getCouponCancellationActionLabel(" paper ")).toBe("Zakończ śledzenie");
    expect(getCouponCancellationActionLabel("MODEL")).toBe("Anuluj i zwróć stawkę");
    expect(getCouponCancellationActionLabel("USER")).toBe("Anuluj i zwróć stawkę");
  });
});

