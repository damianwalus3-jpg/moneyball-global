import { describe, expect, it } from "vitest";
import {
  isFreshOddsPapiTimestamp,
  isOddsPapiKeyConfigured,
  mapOddsPapiSelection,
  oddsPapiRequestUrl,
  oddsPapiTeamKey,
} from "./d1-oddspapi";

describe("OddsPapi multi-bookmaker odds adapter", () => {
  it("reports key presence without exposing the key", () => {
    expect(isOddsPapiKeyConfigured("test-secret")).toBe(true);
    expect(isOddsPapiKeyConfigured("  test-secret  ")).toBe(true);
    expect(isOddsPapiKeyConfigured("")).toBe(false);
    expect(isOddsPapiKeyConfigured("   ")).toBe(false);
    expect(isOddsPapiKeyConfigured(undefined)).toBe(false);
  });

  it("requests one fixture without a bookmaker filter so every bookmaker in the plan is returned", () => {
    const url = new URL(oddsPapiRequestUrl(
      "/odds?fixtureId=id1000001761301153&language=en&verbosity=3",
      "test-key",
    ));
    expect(url.pathname).toBe("/v4/odds");
    expect(url.searchParams.get("fixtureId")).toBe("id1000001761301153");
    expect(url.searchParams.get("bookmakers")).toBeNull();
    expect(url.searchParams.get("language")).toBe("en");
    expect(url.searchParams.get("verbosity")).toBe("3");
    expect(url.searchParams.get("apiKey")).toBe("test-key");
  });

  it("rejects a missing key without sending a provider request", () => {
    expect(() => oddsPapiRequestUrl("/tournaments?sportId=10", " ")).toThrow("ODDSPAPI_API_KEY_NOT_CONFIGURED");
  });

  it("normalizes team names without losing stable matching aliases", () => {
    expect(oddsPapiTeamKey("Bayern München")).toBe("bayern munich");
    expect(oddsPapiTeamKey("FC Köln")).toBe("koln");
    expect(oddsPapiTeamKey("Le Havre AC")).toBe("le havre");
  });

  it("maps supported full-time, double-chance, BTTS and goal-total outcomes", () => {
    expect(mapOddsPapiSelection({ marketType: "1X2" }, "Home")).toEqual({ market: "1X2", selection: "1" });
    expect(mapOddsPapiSelection({ marketName: "Full Time Result" }, "The Draw")).toEqual({ market: "1X2", selection: "X" });
    expect(mapOddsPapiSelection({ marketName: "Double Chance" }, "Home or Draw")).toEqual({ market: "DOUBLE_CHANCE", selection: "1X" });
    expect(mapOddsPapiSelection({ marketName: "Both Teams to Score" }, "Yes")).toEqual({ market: "GOALS", selection: "BTTS_YES" });
    expect(mapOddsPapiSelection({ marketType: "Totals", handicap: "2.5" }, "Over 2.5")).toEqual({ market: "GOALS", selection: "OVER_2.5" });
  });

  it("reads a supported total-goal line from the outcome when market metadata omits the handicap", () => {
    expect(mapOddsPapiSelection({ marketType: "Total Goals" }, "Under 3.5"))
      .toEqual({ market: "GOALS", selection: "UNDER_3.5" });
    expect(mapOddsPapiSelection({ marketName: "Total Goals" }, "Over 2.5"))
      .toEqual({ market: "GOALS", selection: "OVER_2.5" });
  });

  it("rejects unknown markets and unsupported goal lines", () => {
    expect(mapOddsPapiSelection({ marketName: "Correct Score" }, "1-0")).toBeNull();
    expect(mapOddsPapiSelection({ marketType: "Totals", handicap: "4.5" }, "Over 4.5")).toBeNull();
  });

  it("requires a real, non-future timestamp within the six-hour freshness window", () => {
    const now = Date.parse("2026-12-17T06:00:00.000Z");
    expect(isFreshOddsPapiTimestamp("2026-12-17T05:00:00.000Z", now)).toBe(true);
    expect(isFreshOddsPapiTimestamp("2026-12-17T00:00:00.000Z", now)).toBe(true);
    expect(isFreshOddsPapiTimestamp("2026-12-16T23:59:59.000Z", now)).toBe(false);
    expect(isFreshOddsPapiTimestamp("2026-12-17T07:00:00.000Z", now)).toBe(false);
    expect(isFreshOddsPapiTimestamp(null, now)).toBe(false);
  });
});
