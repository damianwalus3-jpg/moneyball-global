import { describe, expect, it } from "vitest";
import {
  ODDS_PAPI_FIXTURE_DISCOVERY_WINDOW_DAYS,
  ODDS_PAPI_FIXTURE_KICKOFF_TOLERANCE_MS,
  buildOddsPapiSettledFixtureDiscoveryWindows,
  buildOddsPapiSettledFixturesWindowPath,
} from "./d1-oddspapi-discovery-windows";

describe("quota-efficient OddsPapi settled-fixture discovery", () => {
  it("groups targeted UTC dates into non-overlapping windows shorter than ten days", () => {
    const windows = buildOddsPapiSettledFixtureDiscoveryWindows([
      { id: "day-09", kickoff_at: "2026-01-09T18:00:00.000Z" },
      { id: "day-01", kickoff_at: "2026-01-01T10:00:00.000Z" },
      { id: "day-08", kickoff_at: "2026-01-08T12:00:00.000Z" },
      { id: "day-10", kickoff_at: "2026-01-10T12:00:00.000Z" },
    ]);
    expect(windows).toHaveLength(2);
    expect(windows[0]).toMatchObject({
      from: "2025-12-31T20:00:00.000Z",
      to: "2026-01-10T03:59:59.999Z",
      target_ids: ["day-01", "day-08", "day-09"],
    });
    expect(windows[1]).toMatchObject({
      from: "2026-01-09T20:00:00.000Z",
      to: "2026-01-19T03:59:59.999Z",
      target_ids: ["day-10"],
    });
    expect(Date.parse(windows[0]!.to) - Date.parse(windows[0]!.from))
      .toBeLessThan(10 * 86_400_000);
  });

  it("includes a four-hour provider kickoff tolerance on both UTC window edges", () => {
    const windows = buildOddsPapiSettledFixtureDiscoveryWindows([
      { id: "first", kickoff_at: "2026-04-01T00:05:00.000Z" },
      { id: "last", kickoff_at: "2026-04-09T23:55:00.000Z" },
    ]);
    expect(windows).toHaveLength(1);
    expect(Date.parse(windows[0]!.from)).toBe(
      Date.parse("2026-04-01T00:00:00.000Z") - ODDS_PAPI_FIXTURE_KICKOFF_TOLERANCE_MS,
    );
    expect(Date.parse(windows[0]!.to)).toBe(
      Date.parse("2026-04-10T00:00:00.000Z") + ODDS_PAPI_FIXTURE_KICKOFF_TOLERANCE_MS - 1,
    );
    expect(Date.parse(windows[0]!.to) - Date.parse(windows[0]!.from))
      .toBeLessThan(10 * 86_400_000);
    expect(ODDS_PAPI_FIXTURE_DISCOVERY_WINDOW_DAYS).toBe(9);
  });

  it("deduplicates target IDs and ignores malformed fixture timestamps", () => {
    const windows = buildOddsPapiSettledFixtureDiscoveryWindows([
      { id: "same", kickoff_at: "2026-02-01T12:00:00Z" },
      { id: "same", kickoff_at: "2026-02-02T12:00:00Z" },
      { id: "invalid", kickoff_at: "not-a-date" },
      { id: "", kickoff_at: "2026-02-01T12:00:00Z" },
    ]);
    expect(windows).toHaveLength(1);
    expect(windows[0]?.target_ids).toEqual(["same"]);
  });

  it("builds a settled-soccer API request with sportId and the official status filter", () => {
    const window = buildOddsPapiSettledFixtureDiscoveryWindows([
      { id: "fixture", kickoff_at: "2026-05-01T12:00:00Z" },
    ])[0]!;
    const url = new URL("https://api.oddspapi.io/v4" + buildOddsPapiSettledFixturesWindowPath(window));
    expect(url.pathname).toBe("/v4/fixtures");
    expect(url.searchParams.get("sportId")).toBe("10");
    expect(url.searchParams.get("from")).toBe("2026-04-30T20:00:00.000Z");
    expect(url.searchParams.get("to")).toBe("2026-05-10T03:59:59.999Z");
    expect(url.searchParams.get("statusId")).toBe("2");
    expect(url.searchParams.get("language")).toBe("en");
    expect(url.searchParams.has("tournamentId")).toBe(false);
  });

  it("rejects invalid or ten-day-and-longer windows and empty target lists", () => {
    expect(() => buildOddsPapiSettledFixturesWindowPath({
      from: "invalid",
      to: "2026-01-10T00:00:00Z",
      target_ids: ["fixture"],
    })).toThrow("ODDSPAPI_INVALID_FIXTURE_DISCOVERY_WINDOW");
    expect(() => buildOddsPapiSettledFixturesWindowPath({
      from: "2026-01-01T00:00:00Z",
      to: "2026-01-11T00:00:00Z",
      target_ids: ["fixture"],
    })).toThrow("ODDSPAPI_INVALID_FIXTURE_DISCOVERY_WINDOW");
    expect(() => buildOddsPapiSettledFixturesWindowPath({
      from: "2026-01-01T00:00:00Z",
      to: "2026-01-02T00:00:00Z",
      target_ids: [],
    })).toThrow("ODDSPAPI_EMPTY_FIXTURE_DISCOVERY_WINDOW");
  });
});
