import { describe, expect, it } from "vitest";
import {
  classifyD1ScanMarketDecision,
  createD1ScanMarketRejectionCounts,
} from "./d1-scan-market-diagnostics";

const complete = {
  probability: 72,
  homeMatches: 8,
  awayMatches: 7,
  coveragePercent: 80,
  freshQuoteAvailable: true,
  expectedValuePercent: 4.2,
};

describe("classifyD1ScanMarketDecision", () => {
  it("accepts a fully qualified model market", () => {
    expect(classifyD1ScanMarketDecision(complete)).toBeNull();
  });

  it("separates a model that could not be calculated from bookmaker eligibility", () => {
    expect(classifyD1ScanMarketDecision({ ...complete, probability: null }))
      .toBe("MODEL_NOT_CALCULATED");
  });

  it("reports insufficient verified history before evaluating probability or odds", () => {
    expect(classifyD1ScanMarketDecision({ ...complete, homeMatches: 3 }))
      .toBe("INSUFFICIENT_HISTORY");
    expect(classifyD1ScanMarketDecision({ ...complete, coveragePercent: 54.9 }))
      .toBe("INSUFFICIENT_HISTORY");
  });

  it("keeps the strict probability floor above 65 percent", () => {
    expect(classifyD1ScanMarketDecision({ ...complete, probability: 65 }))
      .toBe("PROBABILITY_BELOW_THRESHOLD");
  });

  it("reports missing fresh odds independently of model probability", () => {
    expect(classifyD1ScanMarketDecision({ ...complete, freshQuoteAvailable: false }))
      .toBe("NO_FRESH_QUOTE");
  });

  it("reports a fresh quote that does not clear the +3 percent EV gate", () => {
    expect(classifyD1ScanMarketDecision({ ...complete, expectedValuePercent: 2.99 }))
      .toBe("EV_BELOW_THRESHOLD");
  });
});

describe("createD1ScanMarketRejectionCounts", () => {
  it("starts every rejection reason at zero", () => {
    expect(Object.values(createD1ScanMarketRejectionCounts())).toEqual([0, 0, 0, 0, 0]);
  });
});
