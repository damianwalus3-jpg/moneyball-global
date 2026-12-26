import { describe, expect, it } from "vitest";
import {
  ODDS_PAPI_FIXTURE_DISCOVERY_WINDOW_DAYS,
  buildOddsPapiSettledFixtureDiscoveryWindows,
  buildOddsPapiSettledFixturesWindowPath,
} from "./d1-oddspapi-discovery-windows";

describe("quota-efficient OddsPapi settled-fixture discovery", () => {
  it("groups targeted UTC dates into non-overlapping windows shorter than ten days", () => {
    const windows = buildOddsPapiSettledFixtureDiscoveryWindows([
      { id: "day-10", kickoff_at: "2026-01-10T18:00:00.000Z" },
      { id: "day-01", kickoff_at: "2026-01-01T10:00:00.000Z" },
      { id: "day-09", kickoff_at: "2026-01-09T12:00:00.000Z" },
      { id: "day-11", kickoff_at: "2026-01-11T12:00:00.000Z" },
    ]);
    expect(windows).toHaveLength(2);
    expect(windows[0]).toMatchObject({
      from: "2026-01-01T00:00:00.000Z",
      to: "2026-01-10T23:59:59.999Z",
      target_ids: ["day-01", "day-09", "day-10"],
    });
    expect(windows[1]).toMatchObject({
      from: "2026-01-11T00:00:00.000Z",
      to: "2026-01-20T23:59:59.999Z",
      target_ids: ["day-11"],
    });
    expect(Date.parse(windows[0]!.to) - Date.parse(windows[0]!.from))
      .toBeLessThan(ODDS_PAPI_FIXTURE_DISCOVERY_WINDOW_DAYS * 86_400_000);
  });

  it("uses only one window for a target cohort contained in a single ten-calendar-day range", () => {
    const windows = buildOddsPapiSettledFixtureDiscoveryWindows(
      Array.from({ length: 10 }, (_, index) => ({
        id: "fixture-" + index,
        kickoff_at: new Date(Date.UTC(2026, 3, index + 1, 18, 30)).toISOString(),
      })),
    );
    expect(windows).toHaveLength(1);
    expect(windows[0]?.target_ids).toHaveLength(10);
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
    expect(url.searchParams.get("from")).toBe("2026-05-01T00:00:00.000Z");
    expect(url.searchParams.get("to")).toBe("2026-05-10T23:59:59.999Z");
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
