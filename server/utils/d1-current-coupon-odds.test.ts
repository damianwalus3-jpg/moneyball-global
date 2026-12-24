import { describe, expect, it } from "vitest";
import {
  selectFreshCurrentCouponQuote,
  selectFreshCouponQuoteForExpectedValue,
  selectFreshDecisionQuoteForCoupon,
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

const scanDecisionPrediction = {
  market: "1X2",
  selection: "1",
  data_coverage: {
    decision_quote_status: "FRESH_CONFIRMED",
    decision_quote_market: "1X2",
    decision_quote_selection: "1",
    decision_quote_id: "scan-quote-123",
    decision_quote_odds: 2.1,
    decision_quote_source: "API-Football",
    decision_quote_bookmaker: "Bwin Belgium",
    decision_quote_captured_at: "2026-12-18T09:55:00.000Z",
    decision_quote_decided_at: "2026-12-18T09:55:01.000Z",
    decision_quote_provider_polled_at: "2026-12-18T09:55:00.000Z",
    decision_quote_price_timestamp: "2026-12-18T09:54:00.000Z",
    decision_quote_phase: "prematch",
    decision_quote_suspended: false,
  },
};

function selectScanDecision(
  prediction = scanDecisionPrediction,
  minimumOdds = 1,
  minimumExpectedValue = 0.03,
) {
  return selectFreshDecisionQuoteForCoupon(prediction, 70, now, minimumExpectedValue, minimumOdds);
}

describe("selectFreshDecisionQuoteForCoupon", () => {
  it("returns the exact quote snapshot already used by the scan", () => {
    expect(selectScanDecision()).toEqual({
      id: "scan-quote-123",
      odds: 2.1,
      provider: "API-Football",
      bookmaker: "Bwin Belgium",
      capturedAt: "2026-12-18T09:55:00.000Z",
      providerPolledAt: "2026-12-18T09:55:00.000Z",
      priceTimestamp: "2026-12-18T09:54:00.000Z",
      phase: "prematch",
      suspended: false,
      decidedAt: "2026-12-18T09:55:01.000Z",
    });
  });

  it("does not substitute a different price when the scan has no confirmed decision quote", () => {
    expect(selectScanDecision({
      ...scanDecisionPrediction,
      data_coverage: {
        ...scanDecisionPrediction.data_coverage,
        decision_quote_status: "NO_FRESH_QUOTE",
      },
    })).toBeNull();
  });

  it("rejects a decision snapshot older than six hours", () => {
    expect(selectScanDecision({
      ...scanDecisionPrediction,
      data_coverage: {
        ...scanDecisionPrediction.data_coverage,
        decision_quote_decided_at: "2026-12-18T03:59:59.000Z",
      },
    })).toBeNull();
  });

  it("rejects a future decision timestamp", () => {
    expect(selectScanDecision({
      ...scanDecisionPrediction,
      data_coverage: {
        ...scanDecisionPrediction.data_coverage,
        decision_quote_decided_at: "2026-12-18T10:01:00.000Z",
      },
    })).toBeNull();
  });

  it("rejects a snapshot for a different market or selection", () => {
    expect(selectScanDecision({
      ...scanDecisionPrediction,
      market: "GOALS",
    })).toBeNull();
    expect(selectScanDecision({
      ...scanDecisionPrediction,
      selection: "X",
    })).toBeNull();
  });

  it("rejects stale, future, suspended and incomplete decision quotes", () => {
    const base = scanDecisionPrediction.data_coverage;
    const cases = [
      { ...base, decision_quote_captured_at: "2026-12-18T03:59:00.000Z", decision_quote_provider_polled_at: "2026-12-18T03:59:00.000Z", decision_quote_price_timestamp: "2026-12-18T03:58:00.000Z" },
      { ...base, decision_quote_provider_polled_at: "2026-12-18T10:01:00.000Z" },
      { ...base, decision_quote_price_timestamp: "2026-12-18T10:01:00.000Z" },
      { ...base, decision_quote_suspended: true },
      { ...base, decision_quote_id: "" },
      { ...base, decision_quote_bookmaker: "" },
    ];
    for (const data_coverage of cases) {
      expect(selectScanDecision({
        ...scanDecisionPrediction,
        data_coverage,
      })).toBeNull();
    }
  });

  it("accepts an OddsPapi snapshot with an old last-price-change timestamp when capture and poll are fresh", () => {
    const prediction = {
      ...scanDecisionPrediction,
      data_coverage: {
        ...scanDecisionPrediction.data_coverage,
        decision_quote_source: "OddsPapi",
        decision_quote_price_timestamp: "2026-12-17T10:00:00.000Z",
      },
    };
    expect(selectScanDecision(prediction)?.provider).toBe("OddsPapi");
  });

  it("selects an eligible alternative from the same scan snapshot for the MAIN 1.40 floor", () => {
    const prediction = {
      ...scanDecisionPrediction,
      data_coverage: {
        ...scanDecisionPrediction.data_coverage,
        decision_quote_id: "bwin-low",
        decision_quote_odds: 1.32,
        decision_quote_bookmaker: "Bwin Belgium",
        decision_quote_options_complete: true,
        decision_quote_options: [
          {
            id: "bwin-low", odds: 1.32, provider: "API-Football", bookmaker: "Bwin Belgium",
            phase: "prematch", suspended: false, mapped_market: "1X2", mapped_selection: "1",
            captured_at: "2026-12-18T09:55:00.000Z", provider_polled_at: "2026-12-18T09:55:00.000Z",
            price_timestamp: "2026-12-18T09:54:00.000Z",
          },
          {
            id: "unibet-qualified", odds: 1.5, provider: "API-Football", bookmaker: "Unibet Belgium",
            phase: "prematch", suspended: false, mapped_market: "1X2", mapped_selection: "1",
            captured_at: "2026-12-18T09:56:00.000Z", provider_polled_at: "2026-12-18T09:56:00.000Z",
            price_timestamp: "2026-12-18T09:55:00.000Z",
          },
        ],
      },
    };
    expect(selectScanDecision(prediction, 1.4)?.id).toBe("unibet-qualified");
    expect(selectScanDecision(prediction, 1.4)?.odds).toBe(1.5);
  });

  it("uses a qualifying captured alternative even when the stored option list is truncated", () => {
    const prediction = {
      ...scanDecisionPrediction,
      data_coverage: {
        ...scanDecisionPrediction.data_coverage,
        decision_quote_id: "bwin-primary",
        decision_quote_odds: 1.32,
        decision_quote_options_complete: false,
        decision_quote_options: [
          {
            id: "unibet-captured-qualified", odds: 1.5, provider: "API-Football", bookmaker: "Unibet Belgium",
            phase: "prematch", suspended: false, mapped_market: "1X2", mapped_selection: "1",
            captured_at: "2026-12-18T09:56:00.000Z", provider_polled_at: "2026-12-18T09:56:00.000Z",
            price_timestamp: "2026-12-18T09:55:00.000Z",
          },
        ],
      },
    };
    expect(selectScanDecision(prediction, 1.4)?.id).toBe("unibet-captured-qualified");
    expect(selectScanDecision(prediction, 1.4)?.odds).toBe(1.5);
  });
  it("uses a fresh captured alternative when the separately stored primary has expired", () => {
    const prediction = {
      ...scanDecisionPrediction,
      data_coverage: {
        ...scanDecisionPrediction.data_coverage,
        decision_quote_captured_at: "2026-12-18T03:59:00.000Z",
        decision_quote_provider_polled_at: "2026-12-18T03:59:00.000Z",
        decision_quote_price_timestamp: "2026-12-18T03:58:00.000Z",
        decision_quote_options: [{
          id: "fresh-unibet-alternative",
          odds: 1.8,
          provider: "API-Football",
          bookmaker: "Unibet",
          phase: "prematch",
          suspended: false,
          mapped_market: "1X2",
          mapped_selection: "1",
          captured_at: "2026-12-18T09:56:00.000Z",
          provider_polled_at: "2026-12-18T09:56:00.000Z",
          price_timestamp: "2026-12-18T09:55:00.000Z",
        }],
      },
    };
    expect(selectScanDecision(prediction)?.id).toBe("fresh-unibet-alternative");
    expect(selectScanDecision(prediction)?.bookmaker).toBe("Unibet");
  });

  it("compares the separately stored primary even when it falls outside the 30-option snapshot cap", () => {
    const options = Array.from({ length: 30 }, (_, index) => ({
      id: "capped-option-" + index,
      odds: 1.5,
      provider: "API-Football",
      bookmaker: "Bookmaker " + index,
      phase: "prematch",
      suspended: false,
      mapped_market: "1X2",
      mapped_selection: "1",
      captured_at: "2026-12-18T09:56:00.000Z",
      provider_polled_at: "2026-12-18T09:56:00.000Z",
      price_timestamp: "2026-12-18T09:55:00.000Z",
    }));
    const prediction = {
      ...scanDecisionPrediction,
      data_coverage: {
        ...scanDecisionPrediction.data_coverage,
        decision_quote_id: "primary-outside-capped-options",
        decision_quote_odds: 2.2,
        decision_quote_bookmaker: "Pinnacle",
        decision_quote_options_complete: false,
        decision_quote_options: options,
      },
    };
    expect(selectScanDecision(prediction)?.id).toBe("primary-outside-capped-options");
    expect(selectScanDecision(prediction)?.odds).toBe(2.2);
  });

  it("does not use a manual quote through the provider snapshot path", () => {
    expect(selectScanDecision({
      ...scanDecisionPrediction,
      data_coverage: {
        ...scanDecisionPrediction.data_coverage,
        decision_quote_source: "manual",
      },
    })).toBeNull();
  });
});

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

  it("chooses the highest qualifying EV across all bookmakers", () => {
    const bwin = { ...fresh, id: "bwin-low-ev", bookmaker: "Bwin Belgium", odds: 1.4 };
    const unibet = { ...fresh, id: "unibet-qualified", bookmaker: "Unibet", odds: 1.5 };
    const pinnacle = { ...fresh, id: "pinnacle-higher-ev", bookmaker: "Pinnacle", odds: 1.8 };
    expect(selectFreshCouponQuoteForExpectedValue([bwin, pinnacle, unibet], 70, now)?.id)
      .toBe("pinnacle-higher-ev");
  });

  it("chooses the best EV across all bookmakers after applying the MAIN 1.40 floor", () => {
    const bwin = { ...fresh, id: "bwin-below-main-floor", bookmaker: "Bwin Belgium", odds: 1.32 };
    const unibet = { ...fresh, id: "unibet-main-floor", bookmaker: "Unibet", odds: 1.5 };
    const pinnacle = { ...fresh, id: "pinnacle-main-floor", bookmaker: "Pinnacle", odds: 1.8 };
    expect(selectFreshCouponQuoteForExpectedValue([bwin, pinnacle, unibet], 70, now, 0.03, 1.4)?.id)
      .toBe("pinnacle-main-floor");
  });

  it("keeps the highest available quote when every bookmaker is below the MAIN floor for an explicit rejection", () => {
    const bwin = { ...fresh, id: "bwin-below-floor-only", bookmaker: "Bwin Belgium", odds: 1.32 };
    const unibet = { ...fresh, id: "unibet-below-floor-only", bookmaker: "Unibet", odds: 1.38 };
    expect(selectFreshCouponQuoteForExpectedValue([unibet, bwin], 70, now, 0.03, 1.4)?.id)
      .toBe("unibet-below-floor-only");
  });

  it("supports a stricter +5% EV threshold for Kupony Tadzia", () => {
    const bwin = { ...fresh, id: "bwin-below-five", bookmaker: "Bwin", odds: 1.48 };
    const unibet = { ...fresh, id: "unibet-five-plus", bookmaker: "Unibet", odds: 1.51 };
    const pinnacle = { ...fresh, id: "pinnacle-high", bookmaker: "Pinnacle", odds: 1.8 };
    expect(selectFreshCouponQuoteForExpectedValue([bwin, pinnacle, unibet], 70, now, 0.05)?.id)
      .toBe("pinnacle-high");
  });

  it("selects the highest qualifying EV even when Bwin also clears +3%", () => {
    const bwin = { ...fresh, id: "bwin-qualified", bookmaker: "Bwin", odds: 1.6 };
    const unibet = { ...fresh, id: "unibet-higher", bookmaker: "Unibet", odds: 1.9 };
    expect(selectFreshCouponQuoteForExpectedValue([unibet, bwin], 70, now)?.id)
      .toBe("unibet-higher");
  });

  it("retains the highest-EV fresh price for a transparent rejection when no price clears EV", () => {
    const bwin = { ...fresh, id: "bwin-no-value", bookmaker: "Bwin", odds: 1.2 };
    const unibet = { ...fresh, id: "unibet-no-value", bookmaker: "Unibet", odds: 1.25 };
    expect(selectFreshCouponQuoteForExpectedValue([unibet, bwin], 70, now)?.id)
      .toBe("unibet-no-value");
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
