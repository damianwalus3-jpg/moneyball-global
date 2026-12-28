import { describe, expect, it } from "vitest";
import {
  hasSupportedApiFootballMarketQuote,
  mapApiFootballOddsSelection,
} from "./api-football-odds-mapping";

describe("API-Football supported market mapping", () => {
  it("maps only the markets and selections used by the EUROPA D1 scan", () => {
    expect(mapApiFootballOddsSelection("Match Winner", "Home")).toEqual({ market: "1X2", selection: "1" });
    expect(mapApiFootballOddsSelection("Double Chance", "Home/Draw")).toEqual({ market: "DOUBLE_CHANCE", selection: "1X" });
    expect(mapApiFootballOddsSelection("Both Teams Score", "Yes")).toEqual({ market: "GOALS", selection: "BTTS_YES" });
    expect(mapApiFootballOddsSelection("Goals Over/Under", "Over 2.5")).toEqual({ market: "GOALS", selection: "OVER_2.5" });
  });

  it("does not map Asian or unsupported alternate goal lines", () => {
    expect(mapApiFootballOddsSelection("Asian Handicap", "Home -0.75")).toBeNull();
    expect(mapApiFootballOddsSelection("Goals Over/Under", "Over 2.25")).toBeNull();
    expect(mapApiFootballOddsSelection("Goals Over/Under", "Under 4.5")).toBeNull();
  });

  it("counts a snapshot as usable only with a named bookmaker and valid mapped price", () => {
    expect(hasSupportedApiFootballMarketQuote({
      bookmakers: [{
        name: "Bet365",
        bets: [{ name: "Match Winner", values: [{ value: "Home", odd: "2.05" }] }],
      }],
    })).toBe(true);
    expect(hasSupportedApiFootballMarketQuote({
      bookmakers: [{
        name: "Bet365",
        bets: [{ name: "Asian Handicap", values: [{ value: "Home -0.75", odd: "1.90" }] }],
      }],
    })).toBe(false);
    expect(hasSupportedApiFootballMarketQuote({
      bookmakers: [{
        name: "Unknown",
        bets: [{ name: "Match Winner", values: [{ value: "Home", odd: "2.05" }] }],
      }],
    })).toBe(false);
    expect(hasSupportedApiFootballMarketQuote({
      bookmakers: [{
        name: "Bet365",
        bets: [{ name: "Match Winner", values: [{ value: "Home", odd: "1.00" }] }],
      }],
    })).toBe(false);
  });
});
