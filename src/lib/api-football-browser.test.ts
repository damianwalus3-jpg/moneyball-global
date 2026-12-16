import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  brusselsDateKey,
  clearBrowserApiFootballKey,
  prepareBrowserApiFootballScanInput,
  readBrowserApiFootballKey,
  saveBrowserApiFootballKey,
} from "./api-football-browser";

const KEY = "test-api-football-key-123456789012345";

function fixture(
  id: number,
  country: string,
  competition: string,
  home = "Home FC",
  away = "Away FC",
  type = "League",
): Record<string, unknown> {
  return {
    fixture: {
      id,
      date: "2026-12-16T20:00:00+01:00",
      status: { short: "NS", long: "Not Started" },
    },
    league: { id: id + 1000, name: competition, country, type },
    teams: {
      home: { id: id + 2000, name: home },
      away: { id: id + 3000, name: away },
    },
  };
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("browser-direct API-Football full daily scan transport", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("stores the API key only in this browser and supports removal", () => {
    saveBrowserApiFootballKey(KEY);
    expect(readBrowserApiFootballKey()).toBe(KEY);
    clearBrowserApiFootballKey();
    expect(readBrowserApiFootballKey()).toBe("");
  });

  it("fetches the full European domestic fixture day and paginates all odds pages", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [],
        response: [
          fixture(10, "England", "Premier League", "Arsenal", "Chelsea"),
          fixture(11, "Poland", "III Liga", "Team C", "Team D"),
          fixture(12, "England", "FA Cup", "Team E", "Team F", "Cup"),
          fixture(13, "USA", "Major League Soccer", "Team G", "Team H"),
          fixture(14, "Sweden", "Damallsvenskan", "Team I", "Team J"),
          fixture(15, "Poland", "Senior Football Competition", "Team K", "Team L"),
          fixture(16, "Serbia", "Prva Liga", "Loznica", "Metalac GM"),
        ],
        results: 7,
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: [{ fixture: { id: 10 }, teams: {}, bookmakers: [{ name: "Bwin" }] }],
        paging: { current: 1, total: 2 },
      }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: [{ fixture: { id: 11 }, teams: {}, bookmakers: [{ name: "Unibet" }] }],
        paging: { current: 2, total: 2 },
      }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [fixturesUrl, fixturesInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(fixturesUrl).toContain("https://v3.football.api-sports.io/fixtures?");
    expect(fixturesUrl).toContain("date=2026-12-16");
    expect(fixturesUrl).toContain("timezone=Europe%2FBrussels");
    expect(new Headers(fixturesInit.headers).get("x-apisports-key")).toBe(KEY);
    expect(fixturesInit.mode).toBe("cors");
    expect(fixturesInit.credentials).toBe("omit");

    expect(result.api_football_fixture_source).toBe("api-football");
    expect(result.api_football_fixtures_total).toBe(7);
    expect(result.api_football_fixtures_eligible).toBe(4);
    expect(result.api_football_fixtures.map(x => (x["fixture"] as Record<string, unknown>)["id"]  )).toEqual([10, 11, 15, 16]);
    expect(result.api_football_filter_diagnostics.reasons.eligible).toBe(4);
    expect(result.api_football_filter_diagnostics.reasons.non_europe_country).toBe(1);
    expect(result.api_football_filter_diagnostics.samples.some(sample=>sample.competition==="FA Cup"&&sample.reason==="not_league_type")).toBe(true);
    expect(result.api_football_odds).toHaveLength(2);
    expect(result.api_football_odds_pages_fetched).toBe(2);
    expect(result.api_football_odds_pages_total).toBe(2);
    expect(result.api_football_odds_complete).toBe(true);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("does not spend odds calls when the date has no eligible European senior fixtures", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn().mockResolvedValueOnce(response({
      errors: [],
      response: [fixture(10, "USA", "Major League Soccer")],
      results: 1,
      paging: { current: 1, total: 1 },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result.api_football_fixtures_total).toBe(1);
    expect(result.api_football_fixtures_eligible).toBe(0);
    expect(result.api_football_fixtures).toEqual([]);
    expect(result.api_football_odds).toEqual([]);
    expect(result.api_football_odds_complete).toBe(true);
  });

  it("reports a provider firewall/rate-limit response without leaking the key", async () => {
    saveBrowserApiFootballKey(KEY);
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(response({
        errors: [],
        response: [fixture(10, "England", "Premier League")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: { message: "Requests blocked by firewall due to abnormal traffic" },
        response: [],
      }, 403)));

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(result.api_football_error?.code).toBe("RATE_LIMIT");
    expect(result.api_football_fixtures_eligible).toBe(1);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("reports fixture endpoint failures separately and does not request odds", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn().mockResolvedValueOnce(response({
      errors: { message: "temporarily unavailable" },
      response: [],
    }, 503));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result.api_football_fixture_error?.code).toBe("PROVIDER_ERROR");
    expect(result.api_football_fixtures).toEqual([]);
  });

  it("fails safely when the user has not saved a key", async () => {
    await expect(prepareBrowserApiFootballScanInput("2026-12-16")).rejects.toThrow("Zapisz swój klucz");
  });

  it("formats the current date using the Brussels timezone", () => {
    expect(brusselsDateKey(new Date("2026-12-16T23:30:00.000Z"))).toBe("2026-12-17");
  });
});
