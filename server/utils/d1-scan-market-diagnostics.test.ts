import { describe, expect, it } from "vitest";
import {
  classifyD1ScanMarketDecision,
  createD1ScanMarketRejectionCounts,
  selectOddsFallbackModelPicks,
} from "./d1-scan-market-diagnostics";

const complete = {
  probability: 72,
  homeMatches: 12,
  awayMatches: 11,
  coveragePercent: 80,
  freshQuoteAvailable: true,
  expectedValuePercent: 4.2,
};

describe("classifyD1ScanMarketDecision", () => {
  it("accepts a fully qualified model market", () => {
    expect(classifyD1ScanMarketDecision(complete)).toBeNull();
  });

  it("separates model calculation from bookmaker eligibility", () => {
    expect(classifyD1ScanMarketDecision({ ...complete, probability: null }))
      .toBe("MODEL_NOT_CALCULATED");
  });

  it("requires at least ten verified matches for each European team and 55 percent coverage", () => {
    expect(classifyD1ScanMarketDecision({ ...complete, homeMatches: 9, awayMatches: 10 }))
      .toBe("INSUFFICIENT_HISTORY");
    expect(classifyD1ScanMarketDecision({ ...complete, homeMatches: 10, awayMatches: 9 }))
      .toBe("INSUFFICIENT_HISTORY");
    expect(classifyD1ScanMarketDecision({ ...complete, homeMatches: 10, awayMatches: 10 }))
      .toBeNull();
    expect(classifyD1ScanMarketDecision({ ...complete, coveragePercent: 54.9 }))
      .toBe("INSUFFICIENT_HISTORY");
  });

  it("keeps the strict model probability gate above 65 percent", () => {
    expect(classifyD1ScanMarketDecision({ ...complete, probability: 65 }))
      .toBe("PROBABILITY_BELOW_THRESHOLD");
  });

  it("does not let a rejected 1X2 selection reject Double Chance or Goals for the same fixture", () => {
    const rejected1X2 = classifyD1ScanMarketDecision({
      ...complete,
      probability: 65,
    });
    const approvedDoubleChance = classifyD1ScanMarketDecision({
      ...complete,
      probability: 82,
      expectedValuePercent: 4.1,
    });
    const approvedGoals = classifyD1ScanMarketDecision({
      ...complete,
      probability: 70,
      expectedValuePercent: 3.5,
    });

    expect(rejected1X2).toBe("PROBABILITY_BELOW_THRESHOLD");
    expect(approvedDoubleChance).toBeNull();
    expect(approvedGoals).toBeNull();
  });

  it("reports missing fresh odds independently of model quality", () => {
    expect(classifyD1ScanMarketDecision({ ...complete, freshQuoteAvailable: false }))
      .toBe("NO_FRESH_QUOTE");
  });

  it("reports fresh quotes that do not clear the +3 percent EV gate", () => {
    expect(classifyD1ScanMarketDecision({ ...complete, expectedValuePercent: 2.99 }))
      .toBe("EV_BELOW_THRESHOLD");
  });

  it("does not round a sub-threshold raw EV up to an approval", () => {
    expect(classifyD1ScanMarketDecision({ ...complete, expectedValuePercent: 2.9999 }))
      .toBe("EV_BELOW_THRESHOLD");
    expect(classifyD1ScanMarketDecision({ ...complete, expectedValuePercent: 3 }))
      .toBeNull();
  });
});

describe("createD1ScanMarketRejectionCounts", () => {
  it("initializes all reason counters at zero", () => {
    expect(Object.values(createD1ScanMarketRejectionCounts())).toEqual([0, 0, 0, 0, 0]);
  });
});


describe("selectOddsFallbackModelPicks", () => {
  it("requests prices for sub-65% 1X2 outcomes without changing the coupon probability gate", () => {
    const picks = [
      { market: "1X2", selection: "2", probability: 54.2 },
      { market: "1X2", selection: "1", probability: 68.1 },
      { market: "GOALS", selection: "OVER_1.5", probability: 83 },
      { market: "DOUBLE_CHANCE", selection: "1X", probability: 76 },
      { market: "GOALS", selection: "—", probability: null },
      { market: "OTHER", selection: "YES", probability: 90 },
    ];
    expect(selectOddsFallbackModelPicks(picks)).toEqual(picks.slice(0, 4));
    expect(classifyD1ScanMarketDecision({
      ...complete,
      probability: 54.2,
    })).toBe("PROBABILITY_BELOW_THRESHOLD");
  });
});
