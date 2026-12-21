import { describe, expect, it } from "vitest";
import { calculateQuoteMetrics } from "./quote-metrics";

describe("quote metrics keep each probability paired with its own odds", () => {
  it("calculates historic and current quote metrics independently", () => {
    expect(calculateQuoteMetrics(80, 1.8, 5)).toEqual({ ev_percent: 44, potential_return: 9 });
    expect(calculateQuoteMetrics(80, 2.0, 5)).toEqual({ ev_percent: 60, potential_return: 10 });
  });
  it("returns no EV when probability is missing but can still calculate a quote payout", () => {
    expect(calculateQuoteMetrics(null, 2, 5)).toEqual({ ev_percent: null, potential_return: 10 });
  });
  it("rejects invalid probabilities and odds without inventing metrics", () => {
    expect(calculateQuoteMetrics(101, 2, 5)).toEqual({ ev_percent: null, potential_return: 10 });
    expect(calculateQuoteMetrics(80, 1, 5)).toEqual({ ev_percent: null, potential_return: null });
    expect(calculateQuoteMetrics(80, null, 5)).toEqual({ ev_percent: null, potential_return: null });
  });
  it("does not allow negative stakes to produce payout metrics", () => {
    expect(calculateQuoteMetrics(80, 2, -5)).toEqual({ ev_percent: 60, potential_return: null });
  });
});
