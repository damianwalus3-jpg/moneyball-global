import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  brusselsDateKey,
  calculateApiFootballPredictionRequestBudget,
  calculateTeamHistoryRequestBudget,
  getEuropeanTeamHistoryFallbackStartSeason,
  readCachedEuropeanTeamSeasons,
  calculateGlobalTeamHistoryRequestBudget,
  getGlobalTeamHistoryBudgetBlockError,
  parseApiFootballQuotaStatus,
  shouldRequestGlobalTeamHistory,
  getGlobalTeamHistoryRequestIntervalMs,
  getApiFootballRequestIntervalMs,
  hasEuropeanHistoryEnrichmentTimeBudget,
  isGlobalHistoryTargetFixture,
  isEligibleGlobalTeamHistoryTimestamp,
  clearBrowserApiFootballKey,
  hasPendingBrowserApiFootballOdds,
  getBrowserApiFootballOddsContinuationState,
  prepareBrowserApiFootballScanInput,
  filterUpcomingEuropeanHistoryFixtures,
  buildApiFootballFixtureWindowRequestPath,
  readBrowserApiFootballKey,
  saveBrowserApiFootballKey,
  reconcileBrowserApiFootballOddsCursor,
  restoreBrowserApiFootballOddsCursor,
  snapshotBrowserApiFootballOddsCursor,
} from "./api-football-browser";

const KEY = "test-api-football-key-123456789012345";

function fixture(
  id: number,
  country: string,
  competition: string,
  home = "Home FC",
  away = "Away FC",
  type?: string,
): Record<string, unknown> {
  return {
    fixture: {
      id,
      date: "2026-12-16T20:00:00+01:00",
      status: { short: "NS", long: "Not Started" },
    },
    league: { id: id + 1000, name: competition, country, season: 2026, ...(type ? { type } : {}) },
    teams: {
      home: { id: id + 2000, name: home },
      away: { id: id + 3000, name: away },
    },
  };
}

/**
 * History-enrichment tests need a genuinely upcoming NS fixture relative to
 * the real test clock. The production history importer intentionally skips
 * finished/live matches even if the request payload is labelled as today's.
 */
function futureFixture(...args: Parameters<typeof fixture>): Record<string, unknown> {
  const value = fixture(...args);
  const fixtureRow = value["fixture"] as Record<string, unknown>;
  fixtureRow["date"] = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  return value;
}

function leagueEntry(
  id: number,
  name: string,
  country: string,
  type: "League" | "Cup" = "League",
  oddsCoverage?: boolean | null,
) {
  return {
    league: { id, name, type },
    country: { name: country },
    ...(oddsCoverage == null ? {} : { seasons: [{ year: 2026, coverage: { odds: oddsCoverage } }] }),
  };
}

function response(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function accountResponse(
  remaining = 7_490,
  perMinuteRemaining = 7,
): Response {
  return response({
    errors: [],
    response: {
      account: { firstname: "Private", email: "private@example.test" },
      subscription: { plan: "Pro", active: true },
      requests: { current: 7_500 - remaining, limit_day: 7_500 },
    },
  }, 200, { "X-RateLimit-Remaining": String(perMinuteRemaining) });
}

function oddsForAllBookmakers(fixtureId: number, page = 1, total = 1) {
  return response({
    errors: [],
    response: [{
      fixture: { id: fixtureId, date: "2026-12-16T20:00:00+01:00" },
      teams: { home: { name: "Arsenal" }, away: { name: "Chelsea" } },
      update: new Date().toISOString(),
      bookmakers: [
        { id: 6, name: "Bwin", bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.10" }] }] },
        { id: 3, name: "Bet365", bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.12" }] }] },
        { id: 77, name: "Pinnacle", bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.14" }] }] },
      ],
    }],
    paging: { current: page, total },
  });
}

function teamHistoryMatch(
  id: number,
  country: string,
  competition: string,
  leagueType: "League" | "Cup" | "Friendly",
  home: string,
  away: string,
  homeId: number,
  awayId: number,
  kickoffAt = "2026-12-10T18:00:00+00:00",
  leagueId = id + 1000,
  season = 2026,
) {
  return {
    fixture: {
      id,
      date: kickoffAt,
      status: { short: "FT", long: "Match Finished" },
    },
    league: { id: leagueId, season, name: competition, country, type: leagueType },
    teams: { home: { id: homeId, name: home }, away: { id: awayId, name: away } },
    goals: { home: 2, away: 1 },
  };
}

describe("EUROPA team-season cache", () => {
  it("reuses the validated team season list for twenty-four hours", () => {
    const teamId = 2010;
    const cachedAt = Date.parse("2026-12-30T12:00:00.000Z");
    window.localStorage.setItem(
      "moneyball.apiFootball.teamSeasons.v1." + teamId,
      JSON.stringify({ cachedAt, seasons: [2026, 2024, 2025, 2023, "invalid"] }),
    );

    expect(readCachedEuropeanTeamSeasons(teamId, cachedAt + 23 * 60 * 60 * 1000))
      .toEqual([2024, 2025, 2026]);
    expect(readCachedEuropeanTeamSeasons(teamId, cachedAt + 24 * 60 * 60 * 1000))
      .toBeNull();
    expect(readCachedEuropeanTeamSeasons(0, cachedAt)).toBeNull();
  });
});

describe("EUROPA history season discovery", () => {
  it("uses the season before the newest provider season for missing fixture metadata", () => {
    expect(getEuropeanTeamHistoryFallbackStartSeason([2026, 2025, 2024])).toBe(2025);
    expect(getEuropeanTeamHistoryFallbackStartSeason(["2025", "2024"])).toBe(2024);
    expect(getEuropeanTeamHistoryFallbackStartSeason([2023, 2022])).toBeNull();
    expect(getEuropeanTeamHistoryFallbackStartSeason([])).toBeNull();
    expect(getEuropeanTeamHistoryFallbackStartSeason(null)).toBeNull();
  });
});

describe("API-Football fixture request windows", () => {
  it("requests only today's Brussels fixtures for GLOBAL and EUROPA", () => {
    const expected = "/fixtures?date=2026-12-23&timezone=Europe%2FBrussels";
    expect(buildApiFootballFixtureWindowRequestPath("2026-12-23", "global")).toBe(expected);
    expect(buildApiFootballFixtureWindowRequestPath("2026-12-23", "europe")).toBe(expected);
  });

  it("requests tomorrow's fixtures through a separate EUROPA analysis scope", () => {
    const expected = "/fixtures?date=2026-12-24&timezone=Europe%2FBrussels";
    expect(buildApiFootballFixtureWindowRequestPath("2026-12-24", "europe_tomorrow")).toBe(expected);
  });

  it("never adds a following date to the GLOBAL provider request", () => {
    const path = buildApiFootballFixtureWindowRequestPath("2026-03-27", "global");
    expect(path).toContain("date=2026-03-27");
    expect(path).not.toContain("from=");
    expect(path).not.toContain("to=");
  });
});

describe("GLOBAL history versus bookmaker pagination", () => {
  it("does not let the EUROPA odds cursor decide whether GLOBAL may request team history", () => {
    expect(shouldRequestGlobalTeamHistory("global", true, true)).toBe(true);
    expect(shouldRequestGlobalTeamHistory("global", true, false)).toBe(false);
    expect(shouldRequestGlobalTeamHistory("global", false, true)).toBe(false);
    expect(shouldRequestGlobalTeamHistory("europe", true, true)).toBe(false);
  });
});

describe("API-Football quota metadata parsing", () => {
  it("falls back to documented daily quota headers when /status JSON omits request counters", () => {
    const parsed = parseApiFootballQuotaStatus({}, (name) => ({
      "x-ratelimit-requests-limit": "75000",
      "x-ratelimit-requests-remaining": "73970",
      "X-RateLimit-Remaining": "287",
    }[name] ?? null));
    expect(parsed).toEqual({
      requests_current: 1030,
      requests_limit_day: 75000,
      requests_remaining: 73970,
      requests_per_minute_remaining: 287,
    });
  });

  it("prefers authoritative /status JSON and uses headers only for missing values", () => {
    const parsed = parseApiFootballQuotaStatus({ current: 10, limit_day: 7500 }, (name) => ({
      "x-ratelimit-requests-limit": "75000",
      "x-ratelimit-requests-remaining": "74999",
      "X-RateLimit-Remaining": "281",
    }[name] ?? null));
    expect(parsed).toEqual({
      requests_current: 10,
      requests_limit_day: 7500,
      requests_remaining: 7490,
      requests_per_minute_remaining: 281,
    });
  });

  it("leaves quota unverified when both the status JSON and daily headers omit it", () => {
    const parsed = parseApiFootballQuotaStatus({}, () => null);
    expect(parsed.requests_remaining).toBeNull();
    expect(parsed.requests_limit_day).toBeNull();
  });
});

describe("GLOBAL history quota diagnostics", () => {
  it("does not label missing account or daily-quota metadata as an exhausted rate limit", () => {
    expect(getGlobalTeamHistoryBudgetBlockError(null).code).toBe("PROVIDER_ERROR");
    expect(getGlobalTeamHistoryBudgetBlockError({
      plan: null,
      subscription_active: true,
      requests_current: null,
      requests_limit_day: null,
      requests_remaining: null,
      requests_per_minute_remaining: null,
    }).code).toBe("PROVIDER_ERROR");
  });

  it("reports a rate limit only when an active subscription has a verified exhausted quota", () => {
    const base = {
      plan: "Pro",
      subscription_active: true,
      requests_current: 7500,
      requests_limit_day: 7500,
      requests_remaining: 0,
      requests_per_minute_remaining: 300,
    };
    expect(getGlobalTeamHistoryBudgetBlockError(base).code).toBe("RATE_LIMIT");
    expect(getGlobalTeamHistoryBudgetBlockError({
      ...base,
      requests_remaining: 100,
      requests_per_minute_remaining: 0,
    }).code).toBe("RATE_LIMIT");
  });

  it("reports an inactive subscription separately", () => {
    expect(getGlobalTeamHistoryBudgetBlockError({
      plan: "Pro",
      subscription_active: false,
      requests_current: 0,
      requests_limit_day: 7500,
      requests_remaining: 7500,
      requests_per_minute_remaining: 300,
    }).code).toBe("PLAN_ACCESS");
  });
});

describe("browser-direct API-Football full daily scan transport", () => {
  it("reserves daily and per-minute API quota before requesting independent predictions", () => {
    expect(calculateApiFootballPredictionRequestBudget(7_490, 7, 1, 20)).toBe(5);
    expect(calculateApiFootballPredictionRequestBudget(3, 7, 1, 20)).toBe(0);
    expect(calculateApiFootballPredictionRequestBudget(7_490, 2, 1, 20)).toBe(0);
    expect(calculateApiFootballPredictionRequestBudget(null, 7, 0, 20)).toBe(0);
    expect(calculateApiFootballPredictionRequestBudget(7_490, 7, 1, 0)).toBe(0);
  });

  it("GLOBAL fetches real bookmaker odds with its own cursor and never calls PRO predictions", async () => {
    saveBrowserApiFootballKey(KEY);
    const globalFixture = fixture(810, "United States", "Major League Soccer", "Inter Miami", "LA Galaxy", "League");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [globalFixture], results: 1, paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: [leagueEntry(1810, "Major League Soccer", "United States", "League", true)],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(810));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(brusselsDateKey(), KEY, false, "global");

    expect(fetchMock).toHaveBeenCalledTimes(4);
    const urls = fetchMock.mock.calls.map(call => String(call[0]));
    expect(urls[0]).toContain("/fixtures?date=");
    expect(urls[0]).not.toContain("&to=");
    expect(urls[1]).toContain("/leagues?season=2026");
    expect(urls[2]).toContain("/status");
    expect(urls[3]).toContain("/odds?");
    expect(urls[3]).toContain("page=1");
    expect(urls.some(url => url.includes("/predictions?"))).toBe(false);
    expect(result).toMatchObject({
      api_football_scan_scope: "global",
      api_football_fixture_source: "api-football",
      api_football_fixtures_total: 1,
      api_football_fixtures_eligible: 1,
      api_football_odds_pages_fetched: 1,
      api_football_odds_pages_total: 1,
      api_football_odds_complete: true,
      api_football_bookmakers_catalog_status: "not_checked",
    });
    expect(result.api_football_odds).toHaveLength(1);
    expect(result.api_football_bookmaker_queries?.map(query => query.status)).toContain("returned");
    expect(snapshotBrowserApiFootballOddsCursor("global")).toBeNull();
    expect(snapshotBrowserApiFootballOddsCursor("europe")).toBeNull();
    expect(result.api_football_fixtures[0]?.["league"]).toMatchObject({
      id: 1810,
      name: "Major League Soccer",
      country: "United States",
    });
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("GLOBAL fixture discovery rejects lower tiers and unapproved cups while retaining tier two and major cups", async () => {
    saveBrowserApiFootballKey(KEY);
    const fixtures = [
      fixture(811, "United States", "Major League Soccer", "Inter Miami", "LA Galaxy", "League"),
      fixture(812, "United States", "USL Championship", "Louisville City", "Tampa Bay", "League"),
      fixture(813, "United States", "USL League One", "Team C", "Team D", "League"),
      fixture(814, "United States", "US Open Cup", "Team E", "Team F", "Cup"),
      fixture(815, "United States", "Unknown Cup", "Team G", "Team H", "Cup"),
      fixture(816, "Brazil", "Serie A", "Palmeiras", "Flamengo", "League"),
      fixture(817, "Brazil", "Serie C", "Team I", "Team J", "League"),
      fixture(818, "Egypt", "Premier League", "Al Ahly", "Zamalek", "League"),
      fixture(819, "United States", "Premier League 2", "Team K", "Team L", "League"),
    ];
    const catalog = [
      leagueEntry(1811, "Major League Soccer", "United States", "League"),
      leagueEntry(1812, "USL Championship", "United States", "League"),
      leagueEntry(1813, "USL League One", "United States", "League"),
      leagueEntry(1814, "US Open Cup", "United States", "Cup"),
      leagueEntry(1815, "Unknown Cup", "United States", "Cup"),
      leagueEntry(1816, "Serie A", "Brazil", "League"),
      leagueEntry(1817, "Serie C", "Brazil", "League"),
      leagueEntry(1818, "Premier League", "Egypt", "League"),
      leagueEntry(1819, "Premier League 2", "United States", "League"),
    ];
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: fixtures, paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: catalog, paging: { current: 1, total: 1 } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(brusselsDateKey(), KEY, false, "global");

    expect(result.api_football_fixtures_total).toBe(9);
    expect(result.api_football_fixtures_eligible).toBe(4);
    expect(result.api_football_fixtures.map(item => String((item["league"] as Record<string, unknown>)["name"])))
      .toEqual(["Major League Soccer", "USL Championship", "US Open Cup", "Serie A"]);
    expect(result.api_football_filter_diagnostics.reasons["non_global_competition"]).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain("/status");
  });

  it("captures an independent API-Football prediction once, stores it locally and reuses it on repeat scans", async () => {
    saveBrowserApiFootballKey(KEY);
    const futureKickoff = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(10, "England", "Premier League", "Arsenal", "Chelsea"),
      fixture: { id: 10, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [upcoming], paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(10))
      .mockResolvedValueOnce(response({
        errors: [],
        response: [{
          predictions: {
            winner: { id: 2000, name: "Arsenal", comment: "Win or draw" },
            win_or_draw: true,
            under_over: "+2.5",
            goals: { home: "-2.5", away: "-1.5" },
            advice: "Arsenal or draw and over 1.5 goals",
            percent: { home: "55%", draw: "25%", away: "20%" },
          },
          comparison: { form: { home: "75%", away: "25%" } },
        }],
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [upcoming], paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(oddsForAllBookmakers(10));
    vi.stubGlobal("fetch", fetchMock);

    const first = await prepareBrowserApiFootballScanInput(brusselsDateKey(), KEY);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/predictions?fixture=10");
    expect(first.api_football_predictions).toMatchObject([{
      fixture_id: 10,
      status: "available",
      winner_id: 2000,
      winner_name: "Arsenal",
      home_percent: 55,
      draw_percent: 25,
      away_percent: 20,
      win_or_draw: true,
      under_over: "+2.5",
      advice: "Arsenal or draw and over 1.5 goals",
    }]);
    expect(first.api_football_prediction_stats).toMatchObject({
      upcoming_fixtures_considered: 1,
      forecasts_available: 1,
      no_data: 0,
      requests_made: 1,
      cache_hits: 0,
      fixtures_pending: 0,
      complete: true,
    });
    expect(JSON.stringify(first)).not.toContain(KEY);

    const second = await prepareBrowserApiFootballScanInput(brusselsDateKey(), KEY);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/predictions?fixture="))).toHaveLength(1);
    expect(second.api_football_predictions).toEqual(first.api_football_predictions);
    expect(second.api_football_prediction_stats).toMatchObject({
      requests_made: 0,
      cache_hits: 1,
      complete: true,
    });
  });

  it("fetches independent predictions for an eligible fixture even when no bookmaker odds are returned", async () => {
    saveBrowserApiFootballKey(KEY);
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(20, "England", "Premier League", "Arsenal", "Chelsea"),
      fixture: { id: 20, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1020, "Premier League", "England", "League", false)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: [{
          predictions: {
            winner: { id: 2020, name: "Arsenal", comment: "Win or draw" },
            win_or_draw: true,
            under_over: "+2.5",
            goals: { home: "-2.5", away: "-1.5" },
            advice: "Arsenal or draw",
            percent: { home: "51%", draw: "27%", away: "22%" },
          },
        }],
      }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(brusselsDateKey(), KEY);

    expect(result.api_football_odds).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/predictions?fixture=20");
    expect(result.api_football_predictions).toMatchObject([{
      fixture_id: 20,
      status: "available",
      home_percent: 51,
      draw_percent: 27,
      away_percent: 22,
    }]);
    expect(result.api_football_prediction_stats).toMatchObject({
      upcoming_fixtures_considered: 1,
      forecasts_available: 1,
      fixtures_pending: 0,
      complete: true,
    });
  });

  it("treats an API-Football 204 prediction response as a recorded no-data result", async () => {
    saveBrowserApiFootballKey(KEY);
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(21, "England", "Premier League", "Arsenal", "Chelsea"),
      fixture: { id: 21, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const noContent = new Response(null, { status: 204 });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1021, "Premier League", "England", "League", false)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(noContent);
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(brusselsDateKey(), KEY);

    expect(result.api_football_predictions).toMatchObject([{ fixture_id: 21, status: "no_data" }]);
    expect(result.api_football_prediction_stats).toMatchObject({
      upcoming_fixtures_considered: 1,
      forecasts_available: 0,
      no_data: 1,
      fixtures_pending: 0,
      complete: true,
    });
  });

  it("targets only future NS and same-day TBD fixtures for Global history requests", () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    const make = (status: string, date: string) => {
      const row = fixture(900, "Brazil", "Serie A");
      (row["fixture"] as Record<string, unknown>)["status"] = { short: status };
      (row["fixture"] as Record<string, unknown>)["date"] = date;
      return row;
    };
    expect(isGlobalHistoryTargetFixture(make("NS", "2026-12-23T14:00:00.000Z"), now)).toBe(true);
    expect(isGlobalHistoryTargetFixture(make("NS", "2026-12-23T11:00:00.000Z"), now)).toBe(false);
    expect(isGlobalHistoryTargetFixture(make("TBD", "2026-12-23T00:00:00.000Z"), now)).toBe(true);
    expect(isGlobalHistoryTargetFixture(make("TBD", "2026-12-22T00:00:00.000Z"), now)).toBe(false);
    expect(isGlobalHistoryTargetFixture(make("1H", "2026-12-23T14:00:00.000Z"), now)).toBe(false);
    expect(isGlobalHistoryTargetFixture(make("FT", "2026-12-23T14:00:00.000Z"), now)).toBe(false);
    expect(isGlobalHistoryTargetFixture({}, now)).toBe(false);
  });

  it("uses the approved 2024 history cutoff for Global Beta fallback results", () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    expect(isEligibleGlobalTeamHistoryTimestamp(Date.parse("2023-12-31T23:59:59.000Z"), now)).toBe(false);
    expect(isEligibleGlobalTeamHistoryTimestamp(Date.parse("2024-01-01T00:00:00.000Z"), now)).toBe(true);
    expect(isEligibleGlobalTeamHistoryTimestamp(Date.parse("2024-12-31T23:59:59.000Z"), now)).toBe(true);
    expect(isEligibleGlobalTeamHistoryTimestamp(Date.parse("2026-12-23T12:00:01.000Z"), now)).toBe(false);
    expect(isEligibleGlobalTeamHistoryTimestamp(Number.NaN, now)).toBe(false);
  });

  it("uses the live API quota and a safe 100-request paid-plan history batch", () => {
    expect(calculateGlobalTeamHistoryRequestBudget(74_510, 300, 110, "Pro")).toBe(100);
    expect(calculateGlobalTeamHistoryRequestBudget(74_510, 10, 110, "Pro")).toBe(10);
    expect(calculateGlobalTeamHistoryRequestBudget(74_510, 300, 62, "Pro")).toBe(62);
    expect(calculateGlobalTeamHistoryRequestBudget(5, 3, 100, "Pro")).toBe(3);
    expect(calculateGlobalTeamHistoryRequestBudget(0, 300, 100, "Pro")).toBe(0);
    expect(calculateGlobalTeamHistoryRequestBudget(74_510, 0, 100, "Pro")).toBe(0);
    expect(calculateGlobalTeamHistoryRequestBudget(null, 300, 100, "Pro")).toBe(0);
    expect(calculateGlobalTeamHistoryRequestBudget(74_510, null, 110, "Pro")).toBe(100);
    expect(calculateGlobalTeamHistoryRequestBudget(74_510, null, 100, "Free")).toBe(8);
    expect(calculateGlobalTeamHistoryRequestBudget(74_510, null, 100, null)).toBe(8);
    expect(getApiFootballRequestIntervalMs("Pro")).toBe(500);
    expect(getApiFootballRequestIntervalMs("Ultra")).toBe(500);
    expect(getApiFootballRequestIntervalMs("Mega")).toBe(500);
    expect(getApiFootballRequestIntervalMs("Free")).toBe(7_500);
    expect(getApiFootballRequestIntervalMs(null)).toBe(7_500);
    expect(getGlobalTeamHistoryRequestIntervalMs("Pro")).toBe(500);
    expect(getGlobalTeamHistoryRequestIntervalMs("Ultra")).toBe(500);
    expect(getGlobalTeamHistoryRequestIntervalMs("Mega")).toBe(500);
    expect(getGlobalTeamHistoryRequestIntervalMs("Free")).toBe(7_500);
    expect(getGlobalTeamHistoryRequestIntervalMs(null)).toBe(7_500);
  });

  it("allocates a bounded EUROPA history batch while reserving capacity for odds pages", () => {
    expect(calculateTeamHistoryRequestBudget(300, 500)).toBe(60);
    expect(calculateTeamHistoryRequestBudget(7, 20)).toBe(4);
    expect(calculateTeamHistoryRequestBudget(1, 20)).toBe(0);
    expect(calculateTeamHistoryRequestBudget(7_500, 500)).toBe(60);
    expect(calculateTeamHistoryRequestBudget(300, 12)).toBe(12);
  });

  it("ends the optional EUROPA history batch at its 45-second time budget", () => {
    const startedAt = 1_000_000;
    expect(hasEuropeanHistoryEnrichmentTimeBudget(startedAt, startedAt + 44_999)).toBe(true);
    expect(hasEuropeanHistoryEnrichmentTimeBudget(startedAt, startedAt + 45_000)).toBe(false);
    expect(hasEuropeanHistoryEnrichmentTimeBudget(startedAt, startedAt - 1)).toBe(false);
    expect(hasEuropeanHistoryEnrichmentTimeBudget(Number.NaN, startedAt)).toBe(false);
  });

  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("fails closed when a mobile WebView blocks localStorage reads", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage access is denied.", "SecurityError");
    });
    try {
      expect(readBrowserApiFootballKey()).toBe("");
      expect(getBrowserApiFootballOddsContinuationState("2026-12-29", Date.now(), "europe")).toEqual({
        pending: false,
        nextPage: null,
        pagesTotal: null,
        blockedReason: null,
      });
    } finally {
      getItem.mockRestore();
    }
  });

  it("stores the API key only in this browser and supports removal", () => {
    saveBrowserApiFootballKey(KEY);
    expect(readBrowserApiFootballKey()).toBe(KEY);
    clearBrowserApiFootballKey();
    expect(readBrowserApiFootballKey()).toBe("");
  });

  it("fetches all bookmakers in one paginated odds query and reports account quota plus per-league coverage", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [],
        response: [
          futureFixture(10, "England", "Premier League", "Arsenal", "Chelsea"),
          futureFixture(11, "Poland", "III Liga", "Team C", "Team D"),
          futureFixture(12, "England", "FA Cup", "Team E", "Team F"),
          futureFixture(13, "USA", "Major League Soccer", "Team G", "Team H"),
          futureFixture(14, "Sweden", "Damallsvenskan", "Team I", "Team J"),
          futureFixture(15, "Poland", "Senior Football Competition", "Team K", "Team L"),
          futureFixture(16, "Serbia", "Prva Liga", "Loznica", "Metalac GM"),
        ],
        results: 7,
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: [
          leagueEntry(1010, "Premier League", "England", "League", true),
          leagueEntry(1011, "III Liga", "Poland", "League", false),
          leagueEntry(1012, "FA Cup", "England", "Cup", false),
          leagueEntry(1013, "Major League Soccer", "USA", "League", true),
          leagueEntry(1014, "Damallsvenskan", "Sweden", "League", true),
          leagueEntry(1015, "Senior Football Competition", "Poland", "League", null),
          leagueEntry(1016, "Prva Liga", "Serbia", "League", true),
        ],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(response({ errors: [], response: [{
        fixture: { id: 5001, date: "2026-12-10T20:00:00+01:00", status: { short: "FT" } },
        league: { id: 39, name: "Premier League", country: "England" },
        teams: { home: { id: 2010, name: "Arsenal" }, away: { id: 9000, name: "Tottenham" } },
        goals: { home: 2, away: 1 },
      }] }))
      .mockResolvedValueOnce(response({ errors: [], response: [] }))
      .mockResolvedValueOnce(response({ errors: [], response: [] }))
      .mockResolvedValueOnce(response({ errors: [], response: [] }))
      .mockResolvedValueOnce(oddsForAllBookmakers(10));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true);
    expect(fetchMock).toHaveBeenCalledTimes(9);

    const [fixturesUrl, fixturesInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(fixturesUrl).toContain("https://v3.football.api-sports.io/fixtures?");
    expect(fixturesUrl).toContain("date=2026-12-16");
    expect(fixturesUrl).toContain("timezone=Europe%2FBrussels");
    expect(new Headers(fixturesInit.headers).get("x-apisports-key")).toBe(KEY);
    expect(fixturesInit.mode).toBe("cors");
    expect(fixturesInit.credentials).toBe("omit");

    const [statusUrl] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(String(statusUrl)).toBe("https://v3.football.api-sports.io/status");
    const [oddsUrl] = fetchMock.mock.calls[7] as [string, RequestInit];
    expect(String(oddsUrl)).toContain("https://v3.football.api-sports.io/odds?");
    expect(String(oddsUrl)).toContain("date=2026-12-16");
    expect(String(oddsUrl)).toContain("timezone=Europe%2FBrussels");
    expect(String(oddsUrl)).toContain("page=1");
    expect(String(oddsUrl)).not.toContain("bookmaker=");

    expect(result.api_football_fixture_source).toBe("api-football");
    expect(result.api_football_fixtures_total).toBe(7);
    expect(result.api_football_fixtures_eligible).toBe(5);
    expect(result.api_football_fixtures.map(x => (x["fixture"] as Record<string, unknown>)["id"])).toEqual([10, 11, 12, 15, 16]);
    expect(((result.api_football_fixtures[0]!["league"] as Record<string, unknown>)["type"])).toBe("league");
    expect(result.api_football_filter_diagnostics!.reasons["eligible"]).toBe(5);
    expect(result.api_football_filter_diagnostics!.reasons["non_europe_country"]).toBe(1);
    expect(result.api_football_filter_diagnostics!.reasons["cup"]).toBe(0);
    expect(result.api_football_filter_diagnostics!.catalog_seasons).toEqual([2026]);
    expect(result.api_football_filter_diagnostics!.samples.some(sample => sample.competition === "FA Cup")).toBe(false);

    expect(result.api_football_odds).toHaveLength(1);
    expect(result.api_football_history).toMatchObject([{ external_id: "5001", team_id: "2010", home_team: "Arsenal", away_team: "Tottenham", home_score: 2, away_score: 1 }]);
    expect(result.api_football_history_stats).toMatchObject({ teams_total: 10, teams_requested: 2, requests_made: 4, teams_pending: 9, fixtures_received: 1, cached_teams: 0, complete: false });
    expect(result.api_football_odds_pages_fetched).toBe(1);
    expect(result.api_football_odds_pages_total).toBe(1);
    expect(result.api_football_odds_complete).toBe(true);
    const returnedBooks = result.api_football_odds[0]!["bookmakers"] as Array<Record<string, unknown>>;
    expect(returnedBooks.map(book => book["name"])).toEqual(["Bwin", "Bet365", "Pinnacle"]);

    expect(result.api_football_bookmakers_catalog).toEqual([]);
    expect(result.api_football_bookmakers_catalog_total).toBe(0);
    expect(result.api_football_bookmakers_catalog_status).toBe("not_checked");
    expect(result.api_football_account).toEqual({
      plan: "Pro",
      subscription_active: true,
      requests_current: 10,
      requests_limit_day: 7_500,
      requests_remaining: 7_490,
      requests_per_minute_remaining: 7,
    });
    expect(result.api_football_bookmaker_queries?.map(query => [query.id, query.name, query.status, query.fixtures])).toEqual([
      [null, "Wszyscy bukmacherzy", "returned", 1],
    ]);
    expect(result.api_football_odds_coverage).toEqual({
      covered: 2,
      not_covered: 2,
      unknown: 1,
      leagues: expect.arrayContaining([
        expect.objectContaining({ league_id: "1010", odds_available: true }),
        expect.objectContaining({ league_id: "1015", odds_available: null }),
      ]),
    });
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(JSON.stringify(result)).not.toContain("private@example.test");
    expect(JSON.stringify(window.localStorage)).not.toContain("private@example.test");
  });

  it("loads the full season league catalogue in one supported /leagues request", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [],
        response: [fixture(10, "Poland", "III Liga", "Team C", "Team D")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [],
        // The filtered /leagues response contains the complete season catalogue;
        // it does not support a page query parameter.
        response: [
          leagueEntry(999, "Foreign League", "USA", "League"),
          leagueEntry(1010, "III Liga", "Poland", "League"),
        ],
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(10));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY);

    expect(fetchMock).toHaveBeenCalledTimes(4);
    const catalogueUrl = String(fetchMock.mock.calls[1]?.[0]);
    expect(catalogueUrl).toContain("/leagues?season=2026");
    expect(catalogueUrl).not.toContain("page=");
    expect(result.api_football_fixtures_eligible).toBe(1);
    expect(result.api_football_fixtures.map(item =>
      (item["fixture"] as Record<string, unknown>)["id"],
    )).toEqual([10]);
    expect(result.api_football_filter_diagnostics).toMatchObject({
      reasons: { eligible: 1, missing_league_catalog: 0 },
      catalog_pages_fetched: 1,
      catalog_pages_total: 1,
    });
    expect(window.localStorage.getItem("moneyball.apiFootball.leagueCatalog.v3.2026")).not.toBeNull();
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("Global Beta fetches each domestic team across eligible same-country leagues and cups", async () => {
    saveBrowserApiFootballKey(KEY);
    // A previous European scan's cache must never satisfy the Global history lookup.
    window.localStorage.setItem("moneyball.apiFootball.teamHistory.v2.2810", JSON.stringify({
      cachedAt: Date.now(),
      rows: [{ external_id: "europe-only", country: "England", home_team: "Arsenal", away_team: "Chelsea" }],
    }));
    const historyWithoutLeagueType = teamHistoryMatch(
      7001, "Brazil", "Serie A", "League", "Palmeiras", "Santos", 2810, 9010,
      "2026-12-10T18:00:00+00:00", 1810, 2026,
    );
    delete (historyWithoutLeagueType.league as Record<string, unknown>)["type"];
    const globalFixture = fixture(810, "Brazil", "Serie A", "Palmeiras", "Flamengo", "League");
    (globalFixture["fixture"] as Record<string, unknown>)["date"] = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const finishedFixture = fixture(811, "Brazil", "Serie A", "Santos", "Grêmio", "League");
    (finishedFixture["fixture"] as Record<string, unknown>)["status"] = { short: "FT" };
    (finishedFixture["fixture"] as Record<string, unknown>)["date"] = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    (finishedFixture["league"] as Record<string, unknown>)["id"] = 1810;
    const liveFixture = fixture(812, "Brazil", "Serie A", "Corinthians", "Bahia", "League");
    (liveFixture["fixture"] as Record<string, unknown>)["status"] = { short: "1H" };
    (liveFixture["fixture"] as Record<string, unknown>)["date"] = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    (liveFixture["league"] as Record<string, unknown>)["id"] = 1810;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [globalFixture, finishedFixture, liveFixture],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1810, "Serie A", "Brazil", "League")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(810))
      .mockResolvedValueOnce(response({ errors: [], response: [
        historyWithoutLeagueType,
        teamHistoryMatch(7002, "Brazil", "Copa do Brasil", "Cup", "Palmeiras", "Bahia", 2810, 9011, "2026-12-10T18:00:00+00:00", 1811, 2026),
        teamHistoryMatch(7003, "Brazil", "U20 League", "League", "Palmeiras U20", "Santos U20", 2810, 9012, "2026-12-10T18:00:00+00:00", 1810, 2026),
        teamHistoryMatch(7004, "Brazil", "International Friendly", "League", "Palmeiras", "Santos", 2810, 9010, "2026-12-10T18:00:00+00:00", 1810, 2026),
        teamHistoryMatch(7006, "Brazil", "Serie A", "League", "Palmeiras", "Santos", 2810, 9010, "2023-12-31T18:00:00+00:00", 1810, 2026),
        teamHistoryMatch(7007, "Japan", "J1 League", "League", "Palmeiras", "Santos", 2810, 9010, "2026-12-10T18:00:00+00:00", 1910, 2026),
        teamHistoryMatch(7008, "Brazil", "Serie A", "League", "Different FC", "Santos", 9910, 9010, "2026-12-10T18:00:00+00:00", 1810, 2026),
      ] }))
      .mockResolvedValueOnce(response({ errors: [], response: [
        teamHistoryMatch(7005, "Brazil", "Serie A", "League", "Flamengo", "Corinthians", 3810, 9013, "2026-12-10T18:00:00+00:00", 1810, 2026),
      ] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true, "global");

    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain("/status");
    expect(String(fetchMock.mock.calls[3]?.[0])).toContain("/odds?");
    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/fixtures?team=2810&last=99");
    expect(String(fetchMock.mock.calls[4]?.[0])).not.toContain("&league=");
    expect(String(fetchMock.mock.calls[4]?.[0])).not.toContain("&season=");
    expect(String(fetchMock.mock.calls[5]?.[0])).toContain("/fixtures?team=3810&last=99");
    expect(String(fetchMock.mock.calls[5]?.[0])).not.toContain("&league=");
    expect(String(fetchMock.mock.calls[5]?.[0])).not.toContain("&season=");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/predictions?"))).toBe(false);
    expect(result.api_football_scan_scope).toBe("global");
    expect(result.api_football_odds).toHaveLength(1);
    expect(result.api_football_odds_pages_fetched).toBe(1);
    expect(result.api_football_odds_pages_total).toBe(1);
    expect(result.api_football_odds_complete).toBe(true);
    expect(result.api_football_bookmakers_catalog_status).toBe("not_checked");
    expect(result.api_football_predictions).toBeUndefined();
    expect(result.api_football_history).toHaveLength(3);
    expect(result.api_football_history).toEqual(expect.arrayContaining([
      expect.objectContaining({ external_id: "7001", country: "Brazil", league_type: "League" }),
      expect.objectContaining({ external_id: "7002", country: "Brazil", competition: "Copa do Brasil", league_type: "Cup" }),
      expect.objectContaining({ external_id: "7005", country: "Brazil", league_type: "League" }),
    ]));
    expect(result.api_football_history?.some(row =>
      ["7003", "7004", "7006", "7007", "7008", "europe-only"].includes(String(row["external_id"]))
    )).toBe(false);
    expect(result.api_football_history_stats).toMatchObject({
      teams_total: 2, teams_requested: 2, teams_pending: 0,
      fixtures_received: 8, cached_teams: 0, complete: true,
      request_budget: 2, request_interval_ms: 500, account_plan: "Pro",
      daily_quota_limit: 7_500, daily_quota_remaining: 7_489, minute_quota_remaining: 6,
    });
    expect(window.localStorage.getItem("moneyball.apiFootball.globalTeamHistory.v5.2810.country.brazil")).not.toBeNull();
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(JSON.stringify(result)).not.toContain("private@example.test");
  });

  it("re-fetches cached GLOBAL team history below ten after the short-cache window", async () => {
    saveBrowserApiFootballKey(KEY);
    const homeId = 2810;
    const awayId = 3810;
    const old = Date.now() - 7 * 60 * 60 * 1000;
    const makeRows = (teamId: number, team: string, count: number) => Array.from({ length: count }, (_, index) => ({
      external_id: String(8400 + teamId + index),
      team_id: String(teamId),
      competition: "Serie A",
      league_type: "League",
      country: "Brazil",
      home_team: team,
      away_team: "Opponent " + index,
      kickoff_at: "2026-12-" + String(10 - (index % 8)).padStart(2, "0") + "T18:00:00.000Z",
      home_score: 2,
      away_score: 1,
    }));
    window.localStorage.setItem(
      "moneyball.apiFootball.globalTeamHistory.v5." + homeId + ".country.brazil",
      JSON.stringify({ cachedAt: old, rows: makeRows(homeId, "Palmeiras", 4) }),
    );
    window.localStorage.setItem(
      "moneyball.apiFootball.globalTeamHistory.v5." + awayId + ".country.brazil",
      JSON.stringify({ cachedAt: old, rows: makeRows(awayId, "Flamengo", 10) }),
    );
    const target = fixture(810, "Brazil", "Serie A", "Palmeiras", "Flamengo", "League");
    (target["fixture"] as Record<string, unknown>)["date"] = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const fetchedHomeHistory = Array.from({ length: 10 }, (_, index) =>
      teamHistoryMatch(
        9500 + index, "Brazil", "Serie A", "League",
        "Palmeiras", "Opponent " + index, homeId, 9900 + index,
        "2026-12-" + String(10 - index).padStart(2, "0") + "T18:00:00+00:00",
        1810, 2026,
      ),
    );
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [target], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1810, "Serie A", "Brazil", "League")], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(810))
      .mockResolvedValueOnce(response({ errors: [], response: fetchedHomeHistory }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(brusselsDateKey(), KEY, true, "global");

    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/fixtures?team=2810&last=99");
    expect(String(fetchMock.mock.calls[4]?.[0])).not.toContain("&league=");
    expect(result.api_football_history).toHaveLength(20);
    expect(result.api_football_history?.filter(row => row["team_id"] === String(homeId))).toHaveLength(10);
    expect(result.api_football_history?.filter(row => row["team_id"] === String(awayId))).toHaveLength(10);
    expect(result.api_football_history_stats).toMatchObject({
      teams_total: 2,
      teams_requested: 1,
      requests_made: 1,
      teams_pending: 0,
      cached_teams: 1,
      teams_with_minimum_history: 2,
      teams_with_short_history: 0,
      history_ready: true,
      complete: true,
    });
    expect(window.localStorage.getItem(
      "moneyball.apiFootball.globalTeamHistory.v5.2810.country.brazil",
    )).not.toBeNull();
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("keeps generic World cup history on its exact tournament and season", async () => {
    saveBrowserApiFootballKey(KEY);
    const cupFixture = fixture(850, "World", "Copa Libertadores", "Flamengo", "Palmeiras", "Cup");
    (cupFixture["fixture"] as Record<string, unknown>)["date"] = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    (cupFixture["league"] as Record<string, unknown>)["id"] = 1810;
    (cupFixture["league"] as Record<string, unknown>)["season"] = 2026;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [cupFixture], paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1810, "Copa Libertadores", "World", "Cup")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(850))
      .mockResolvedValueOnce(response({ errors: [], response: [
        teamHistoryMatch(7101, "World", "Copa Libertadores", "Cup", "Flamengo", "River Plate", 2850, 9010, "2026-12-10T18:00:00+00:00", 1810, 2026),
        teamHistoryMatch(7102, "World", "Copa Sudamericana", "Cup", "Flamengo", "Independiente", 2850, 9011, "2026-12-09T18:00:00+00:00", 1811, 2026),
        teamHistoryMatch(7103, "Brazil", "Brasileirao Serie A", "League", "Flamengo", "Botafogo", 2850, 9012, "2026-12-08T18:00:00+00:00", 1010, 2026),
      ] }))
      .mockResolvedValueOnce(response({ errors: [], response: [
        teamHistoryMatch(7104, "World", "Copa Libertadores", "Cup", "Palmeiras", "Boca Juniors", 3850, 9013, "2026-12-10T18:00:00+00:00", 1810, 2026),
      ] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true, "global");

    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(String(fetchMock.mock.calls[3]?.[0])).toContain("/odds?");
    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/fixtures?team=2850&league=1810&season=2026&last=99");
    expect(String(fetchMock.mock.calls[5]?.[0])).toContain("/fixtures?team=3850&league=1810&season=2026&last=99");
    expect(result.api_football_history).toHaveLength(2);
    expect(result.api_football_history?.map(row => String(row["external_id"])).sort()).toEqual(["7101", "7104"]);
    expect(window.localStorage.getItem("moneyball.apiFootball.globalTeamHistory.v5.2850.exact.world.1810.2026")).not.toBeNull();
  });

  it("uses non-European Brazil cup history and rejects the same fixtures from other countries", async () => {
    saveBrowserApiFootballKey(KEY);
    const cupFixture = fixture(851, "Brazil", "Copa do Brasil", "Flamengo", "Palmeiras", "Cup");
    (cupFixture["fixture"] as Record<string, unknown>)["date"] = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    (cupFixture["league"] as Record<string, unknown>)["id"] = 1812;
    (cupFixture["league"] as Record<string, unknown>)["season"] = 2026;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [cupFixture], paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1812, "Copa do Brasil", "Brazil", "Cup")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(851))
      .mockResolvedValueOnce(response({ errors: [], response: [
        teamHistoryMatch(7111, "Brazil", "Serie A", "League", "Flamengo", "Other FC", 2851, 9010, "2026-12-10T18:00:00+00:00", 1813, 2026),
        teamHistoryMatch(7113, "Argentina", "Primera Division", "League", "Flamengo", "Other FC", 2851, 9012, "2026-12-09T18:00:00+00:00", 1910, 2026),
      ] }))
      .mockResolvedValueOnce(response({ errors: [], response: [
        teamHistoryMatch(7112, "Brazil", "Serie A", "League", "Palmeiras", "Other FC", 3851, 9011, "2026-12-10T18:00:00+00:00", 1814, 2026),
        teamHistoryMatch(7114, "Brazil", "Serie A", "League", "Other FC", "Other Club", 9910, 9911, "2026-12-10T18:00:00+00:00", 1813, 2026),
      ] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true, "global");

    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(String(fetchMock.mock.calls[3]?.[0])).toContain("/odds?");
    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/fixtures?team=2851&last=99");
    expect(String(fetchMock.mock.calls[4]?.[0])).not.toContain("&league=");
    expect(String(fetchMock.mock.calls[5]?.[0])).toContain("/fixtures?team=3851&last=99");
    expect(result.api_football_history).toHaveLength(2);
    expect(result.api_football_history).toEqual(expect.arrayContaining([
      expect.objectContaining({ external_id: "7111", country: "Brazil", competition: "Serie A" }),
      expect.objectContaining({ external_id: "7112", country: "Brazil", competition: "Serie A" }),
    ]));
    expect(result.api_football_history?.some(row => ["7113", "7114"].includes(String(row["external_id"])))).toBe(false);
  });

  it("does not call Global Beta team-history endpoints when the provider quota is unknown", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [(() => { const row = fixture(811, "Japan", "J1 League", "Kashima Antlers", "Urawa Reds", "League"); (row["fixture"] as Record<string, unknown>)["date"] = new Date(Date.now() + 60 * 60 * 1000).toISOString(); return row; })()],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1811, "J1 League", "Japan", "League")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: {
          subscription: { plan: "Pro", active: true },
          requests: {},
        },
      }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true, "global");

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/odds?"))).toBe(false);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/fixtures?team="))).toBe(false);
    expect(result.api_football_history).toEqual([]);
    expect(result.api_football_history_stats).toMatchObject({
      teams_total: 2, teams_requested: 0, teams_pending: 2, cached_teams: 0,
      complete: false, error: { code: "PROVIDER_ERROR" },
    });
  });

  it("does not fetch Global Beta team history when the API-Football subscription is inactive", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [(() => { const row = fixture(812, "Brazil", "Serie A", "Palmeiras", "Flamengo", "League"); (row["fixture"] as Record<string, unknown>)["date"] = new Date(Date.now() + 60 * 60 * 1000).toISOString(); return row; })()],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1812, "Serie A", "Brazil", "League")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: {
          subscription: { plan: "Pro", active: false },
          requests: { current: 10, limit_day: 7_500 },
        },
      }, 200, { "X-RateLimit-Remaining": "7" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true, "global");

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/fixtures?team="))).toBe(false);
    expect(result.api_football_history).toEqual([]);
    expect(result.api_football_history_stats).toMatchObject({
      teams_total: 2, teams_requested: 0, teams_pending: 2, cached_teams: 0,
      complete: false, error: { code: "PLAN_ACCESS" },
    });
  });

  it("reports terminal short team caches separately from transport completion", async () => {
    saveBrowserApiFootballKey(KEY);
    const homeId = 2010;
    const awayId = 3010;
    const makeRows = (teamId: number, team: string, count: number) => Array.from({ length: count }, (_, index) => ({
      external_id: String(8000 + teamId + index),
      team_id: String(teamId),
      competition: "Premier League",
      league_type: "League",
      country: "England",
      home_team: team,
      away_team: "Opponent " + index,
      kickoff_at: "2026-08-" + String(10 + index).padStart(2, "0") + "T18:00:00.000Z",
      home_score: 2,
      away_score: 1,
    }));
    const homeRows = makeRows(homeId, "Arsenal", 7);
    window.localStorage.setItem("moneyball.apiFootball.teamHistory.v4." + homeId, JSON.stringify({
      cachedAt: Date.now(),
      rows: [...homeRows, homeRows[0], homeRows[1]],
      complete: true,
      needsRecent: false,
      nextSeason: 2023,
    }));
    window.localStorage.setItem("moneyball.apiFootball.teamHistory.v4." + awayId, JSON.stringify({
      cachedAt: Date.now(),
      rows: makeRows(awayId, "Chelsea", 10),
      complete: true,
      needsRecent: false,
      nextSeason: 2023,
    }));

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [futureFixture(10, "England", "Premier League", "Arsenal", "Chelsea")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(10));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true);

    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/fixtures?team="))).toBe(false);
    expect(result.api_football_history_stats).toMatchObject({
      teams_total: 2,
      teams_requested: 0,
      teams_pending: 0,
      cached_teams: 2,
      teams_with_minimum_history: 1,
      teams_with_short_history: 1,
      history_ready: false,
      complete: true,
      request_interval_ms: 500,
    });
    expect(result.api_football_history_stats?.short_history_samples).toEqual([
      expect.objectContaining({ team_id: String(homeId), team: "Arsenal", matches: 7 }),
    ]);
  });

  it("discovers available team seasons when the upcoming fixture omits its season", async () => {
    saveBrowserApiFootballKey(KEY);
    const homeId = 2010;
    const awayId = 3010;
    const target = futureFixture(10, "England", "Premier League", "Arsenal", "Chelsea");
    delete (target["league"] as Record<string, unknown>)["season"];

    const homeRecent = teamHistoryMatch(
      7100, "England", "Premier League", "League",
      "Arsenal", "Recent Home Opponent", homeId, 8100,
      "2026-12-10T18:00:00+00:00", 39, 2026,
    );
    const awayRecent = teamHistoryMatch(
      7101, "England", "Premier League", "League",
      "Recent Away Opponent", "Chelsea", 8101, awayId,
      "2026-12-10T18:00:00+00:00", 39, 2026,
    );
    const home2025 = Array.from({ length: 9 }, (_, index) =>
      teamHistoryMatch(
        7200 + index, "England", "Premier League", "League",
        "Arsenal", "Home Opponent " + index, homeId, 8200 + index,
        "2025-04-" + String(10 + index).padStart(2, "0") + "T18:00:00+00:00", 39, 2025,
      ));
    const away2025 = Array.from({ length: 9 }, (_, index) =>
      teamHistoryMatch(
        7300 + index, "England", "Premier League", "League",
        "Away Opponent " + index, "Chelsea", 8300 + index, awayId,
        "2025-04-" + String(10 + index).padStart(2, "0") + "T18:00:00+00:00", 39, 2025,
      ));

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [target], paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(100, 100))
      .mockResolvedValueOnce(response({ errors: [], response: [homeRecent] }))
      .mockResolvedValueOnce(response({ errors: [], response: [2024, 2025, 2026] }))
      .mockResolvedValueOnce(response({ errors: [], response: home2025 }))
      .mockResolvedValueOnce(response({ errors: [], response: [awayRecent] }))
      .mockResolvedValueOnce(response({ errors: [], response: [2024, 2025, 2026] }))
      .mockResolvedValueOnce(response({ errors: [], response: away2025 }))
      .mockResolvedValueOnce(oddsForAllBookmakers(10))
      .mockResolvedValueOnce(response({ errors: [], response: [] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true);

    const historyUrls = fetchMock.mock.calls.map(([url]) => String(url))
      .filter(url => url.includes("/fixtures?team=") || url.includes("/teams/seasons?team="));
    expect(historyUrls).toHaveLength(6);
    expect(historyUrls.some(url => url.includes("/teams/seasons?team=2010"))).toBe(true);
    expect(historyUrls.some(url => url.includes("/teams/seasons?team=3010"))).toBe(true);
    expect(historyUrls.some(url => url.includes("season=2025&from=2025-01-01"))).toBe(true);
    expect(historyUrls.some(url => url.includes("season=2024&from=2025-01-01"))).toBe(false);
    expect(result.api_football_history_stats).toMatchObject({
      teams_total: 2,
      teams_requested: 2,
      requests_made: 6,
      teams_pending: 0,
      cached_teams: 0,
      teams_with_minimum_history: 2,
      teams_with_short_history: 0,
      history_ready: true,
      complete: true,
    });
    const homeRows = result.api_football_history?.filter(row => row["team_id"] === String(homeId)) ?? [];
    const awayRows = result.api_football_history?.filter(row => row["team_id"] === String(awayId)) ?? [];
    expect(homeRows).toHaveLength(10);
    expect(awayRows).toHaveLength(10);
    expect(new Set(homeRows.map(row => String(row["external_id"]))).size).toBe(10);
    expect(new Set(awayRows.map(row => String(row["external_id"]))).size).toBe(10);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("uses persistent D1 history by default without requesting per-team match history", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [fixture(10, "England", "Premier League", "Arsenal", "Chelsea")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(10));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/fixtures?team="))).toBe(false);
    expect(result.api_football_history).toBeUndefined();
    expect(result.api_football_history_stats).toBeUndefined();
    expect(result.api_football_odds).toHaveLength(1);
    expect(result.api_football_account?.requests_remaining).toBe(7_490);
  });

  it("continues short EUROPA history through the prior supported season when minute metadata is absent", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [futureFixture(10, "England", "Premier League", "Arsenal", "Chelsea")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: {
          subscription: { plan: "Pro", active: true },
          requests: { current: 10, limit_day: 7_500 },
        },
      }))
      .mockResolvedValueOnce(response({ errors: [], response: [{
        fixture: { id: 7001, date: "2026-12-10T20:00:00+01:00", status: { short: "FT" } },
        league: { id: 39, season: 2026, name: "Premier League", country: "England", type: "League" },
        teams: { home: { id: 2010, name: "Arsenal" }, away: { id: 9000, name: "Tottenham" } },
        goals: { home: 2, away: 1 },
      }] }))
      .mockResolvedValueOnce(response({ errors: [], response: [] })) // home API season 2025
      .mockResolvedValueOnce(response({ errors: [], response: [] })) // home API season 2024
      .mockResolvedValueOnce(response({ errors: [], response: [{
        fixture: { id: 7002, date: "2026-12-10T20:00:00+01:00", status: { short: "FT" } },
        league: { id: 39, season: 2026, name: "Premier League", country: "England", type: "League" },
        teams: { home: { id: 9001, name: "Tottenham" }, away: { id: 3010, name: "Chelsea" } },
        goals: { home: 0, away: 1 },
      }] }))
      .mockResolvedValueOnce(response({ errors: [], response: [] })) // away API season 2025
      .mockResolvedValueOnce(response({ errors: [], response: [] })) // away API season 2024
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true);

    expect(fetchMock).toHaveBeenCalledTimes(11);
    expect(result.api_football_account?.requests_per_minute_remaining).toBeNull();
    expect(result.api_football_scan_scope).toBe("europe");
    expect(result.api_football_history).toMatchObject([
      { external_id: "7001", team_id: "2010", home_team: "Arsenal", away_team: "Tottenham", home_score: 2, away_score: 1 },
      { external_id: "7002", team_id: "3010", home_team: "Tottenham", away_team: "Chelsea", home_score: 0, away_score: 1 },
    ]);
    expect(result.api_football_history_stats).toMatchObject({
      teams_total: 2, teams_requested: 2, requests_made: 6, fixtures_received: 2, cached_teams: 0, complete: true,
    });
    expect(String(fetchMock.mock.calls[3]?.[0])).toContain("/fixtures?team=2010&last=99");
    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/fixtures?team=2010&season=2025&from=2025-01-01");
    expect(String(fetchMock.mock.calls[5]?.[0])).toContain("/fixtures?team=2010&season=2024&from=2025-01-01");
    expect(String(fetchMock.mock.calls[6]?.[0])).toContain("/fixtures?team=3010&last=99");
    expect(String(fetchMock.mock.calls[7]?.[0])).toContain("/fixtures?team=3010&season=2025&from=2025-01-01");
    expect(String(fetchMock.mock.calls[8]?.[0])).toContain("/fixtures?team=3010&season=2024&from=2025-01-01");
    // Both provider season years are checked. The terminal short
    // sample is cached to avoid repeating billable queries, but stays below
    // the 10-match coupon gate in the model.
    expect(JSON.parse(window.localStorage.getItem("moneyball.apiFootball.teamHistory.v4.2010") ?? "{}"))
      .toMatchObject({ complete: true, rows: [expect.objectContaining({ external_id: "7001" })] });
    expect(JSON.parse(window.localStorage.getItem("moneyball.apiFootball.teamHistory.v4.3010") ?? "{}"))
      .toMatchObject({ complete: true, rows: [expect.objectContaining({ external_id: "7002" })] });
    expect(window.localStorage.getItem("moneyball.apiFootball.teamHistory.v2.2010")).toBeNull();
  });

  it("fills each EUROPA team to ten using exact team+season results and de-duplicates repeated fixtures", async () => {
    saveBrowserApiFootballKey(KEY);
    const homeId = 2010;
    const awayId = 3010;
    const homeRecent = Array.from({ length: 7 }, (_, index) =>
      teamHistoryMatch(8000 + index, "England", "Premier League", "League",
        "Arsenal", "Home Opponent " + index, homeId, 8100 + index,
        "2026-08-" + String(10 + index).padStart(2, "0") + "T18:00:00+00:00", 39, 2026));
    const awayRecent = Array.from({ length: 7 }, (_, index) =>
      teamHistoryMatch(8100 + index, "England", "Premier League", "League",
        "Away Opponent " + index, "Chelsea", 8200 + index, awayId,
        "2026-08-" + String(10 + index).padStart(2, "0") + "T18:00:00+00:00", 39, 2026));
    const homeSeason = [
      homeRecent[0]!,
      ...Array.from({ length: 3 }, (_, index) =>
        teamHistoryMatch(8020 + index, "England", "Premier League", "League",
          "Arsenal", "2025 Home Opponent " + index, homeId, 8300 + index,
          "2025-04-" + String(10 + index).padStart(2, "0") + "T18:00:00+00:00", 39, 2025)),
    ];
    const awaySeason = [
      awayRecent[0]!,
      ...Array.from({ length: 3 }, (_, index) =>
        teamHistoryMatch(8120 + index, "England", "Premier League", "League",
          "2025 Away Opponent " + index, "Chelsea", 8400 + index, awayId,
          "2025-04-" + String(10 + index).padStart(2, "0") + "T18:00:00+00:00", 39, 2025)),
    ];
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [futureFixture(10, "England", "Premier League", "Arsenal", "Chelsea")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 20))
      .mockResolvedValueOnce(response({ errors: [], response: homeRecent }))
      .mockResolvedValueOnce(response({ errors: [], response: homeSeason }))
      .mockResolvedValueOnce(response({ errors: [], response: awayRecent }))
      .mockResolvedValueOnce(response({ errors: [], response: awaySeason }))
      .mockResolvedValueOnce(oddsForAllBookmakers(10));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true);

    expect(fetchMock).toHaveBeenCalledTimes(9);
    expect(String(fetchMock.mock.calls[3]?.[0])).toContain("/fixtures?team=2010&last=99");
    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/fixtures?team=2010&season=2025");
    expect(String(fetchMock.mock.calls[5]?.[0])).toContain("/fixtures?team=3010&last=99");
    expect(String(fetchMock.mock.calls[6]?.[0])).toContain("/fixtures?team=3010&season=2025");
    expect(result.api_football_history_stats).toMatchObject({
      teams_total: 2,
      teams_requested: 2,
      requests_made: 4,
      teams_pending: 0,
      fixtures_received: 22,
      cached_teams: 0,
      complete: true,
      request_budget: 6,
    });
    const homeIds = result.api_football_history
      ?.filter(row => row["team_id"] === String(homeId))
      .map(row => String(row["external_id"]));
    const awayIds = result.api_football_history
      ?.filter(row => row["team_id"] === String(awayId))
      .map(row => String(row["external_id"]));
    expect(new Set(homeIds).size).toBe(10);
    expect(new Set(awayIds).size).toBe(10);
    expect(homeIds).toHaveLength(10);
    expect(awayIds).toHaveLength(10);
    expect(window.localStorage.getItem("moneyball.apiFootball.teamHistory.v4.2010")).not.toBeNull();
    expect(window.localStorage.getItem("moneyball.apiFootball.teamHistory.v4.3010")).not.toBeNull();
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("resumes EUROPA history through API season 2024 but rejects fixtures dated before 2025", async () => {
    saveBrowserApiFootballKey(KEY);
    const homeId = 2010;
    const awayId = 3010;
    const cachedRecent = Array.from({ length: 7 }, (_, index) => ({
      external_id: String(9000 + index),
      team_id: String(homeId),
      competition: "Premier League",
      league_type: "League",
      country: "England",
      home_team: "Arsenal",
      away_team: "Cached Opponent " + index,
      kickoff_at: "2025-08-" + String(10 + index).padStart(2, "0") + "T18:00:00.000Z",
      home_score: 2,
      away_score: 1,
    }));
    // v3 may claim that 7/10 is terminal because it stopped before API season 2024.
    window.localStorage.setItem("moneyball.apiFootball.teamHistory.v3.2010", JSON.stringify({
      cachedAt: Date.now(),
      rows: cachedRecent,
      complete: true,
      needsRecent: false,
      nextSeason: 2024,
    }));
    window.localStorage.setItem("moneyball.apiFootball.teamHistory.v4.2010", JSON.stringify({
      cachedAt: Date.now(),
      rows: cachedRecent,
      complete: false,
      needsRecent: false,
      nextSeason: 2026,
    }));
    // This other side is already complete and must not consume any API calls.
    window.localStorage.setItem("moneyball.apiFootball.teamHistory.v4.3010", JSON.stringify({
      cachedAt: Date.now(),
      rows: [],
      complete: true,
    }));

    const firstFetch = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [futureFixture(10, "England", "Premier League", "Arsenal", "Chelsea")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)],
        paging: { current: 1, total: 1 },
      }))
      // Two requests remain: reserve one for odds, use one for history continuation.
      .mockResolvedValueOnce(accountResponse(2, 2))
      .mockResolvedValueOnce(response({ errors: [], response: [] }))
      .mockResolvedValueOnce(oddsForAllBookmakers(10));
    vi.stubGlobal("fetch", firstFetch);

    const partial = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true);

    const firstHistoryUrl = String(firstFetch.mock.calls.find(([url]) => String(url).includes("/fixtures?team="))?.[0]);
    expect(firstHistoryUrl).toContain("/fixtures?team=2010&season=2026&from=2025-01-01");
    expect(firstFetch.mock.calls.some(([url]) => String(url).includes("/fixtures?team=2010&last=99"))).toBe(false);
    expect(partial.api_football_history_stats).toMatchObject({
      teams_total: 2,
      teams_requested: 1,
      requests_made: 1,
      teams_pending: 1,
      cached_teams: 1,
      complete: false,
      request_budget: 1,
    });
    expect(JSON.parse(window.localStorage.getItem("moneyball.apiFootball.teamHistory.v4.2010") ?? "{}"))
      .toMatchObject({ complete: false, needsRecent: false, nextSeason: 2025 });

    vi.unstubAllGlobals();
    // Force the second scan to observe the refreshed provider quota, not the 45-second status cache.
    window.localStorage.removeItem("moneyball.apiFootball.accountStatus.v1");
    const season2025 = [
      teamHistoryMatch(9000, "England", "Premier League", "League",
        "Arsenal", "Cached Opponent 0", homeId, 8100,
        "2025-08-10T18:00:00+00:00", 39, 2025),
      ...Array.from({ length: 2 }, (_, index) =>
        teamHistoryMatch(9020 + index, "England", "Premier League", "League",
          "Arsenal", "2025 Opponent " + index, homeId, 8300 + index,
          "2025-04-" + String(10 + index).padStart(2, "0") + "T18:00:00+00:00", 39, 2025)),
    ];
    const season2024 = [
      teamHistoryMatch(9040, "England", "Premier League", "League",
        "Arsenal", "2025 Spring Opponent", homeId, 8500,
        "2025-05-10T18:00:00+00:00", 39, 2024),
      teamHistoryMatch(9041, "England", "Premier League", "League",
        "Arsenal", "2024 Winter Opponent", homeId, 8501,
        "2024-12-10T18:00:00+00:00", 39, 2024),
      teamHistoryMatch(9042, "England", "Premier League", "League",
        "Arsenal", "2024 Autumn Opponent", homeId, 8502,
        "2024-11-10T18:00:00+00:00", 39, 2024),
    ];
    const resumeFetch = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [futureFixture(10, "England", "Premier League", "Arsenal", "Chelsea")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(100, 100))
      .mockResolvedValueOnce(response({ errors: [], response: season2025 }))
      .mockResolvedValueOnce(response({ errors: [], response: season2024 }))
      .mockResolvedValueOnce(oddsForAllBookmakers(10));
    vi.stubGlobal("fetch", resumeFetch);

    const resumed = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true);

    const historyUrls = resumeFetch.mock.calls
      .map(([url]) => String(url))
      .filter(url => url.includes("/fixtures?team="));
    expect(historyUrls).toHaveLength(2);
    expect(historyUrls[0]).toContain("/fixtures?team=2010&season=2025&from=2025-01-01");
    expect(historyUrls[1]).toContain("/fixtures?team=2010&season=2024&from=2025-01-01");
    expect(historyUrls.some(url => url.includes("&last=99"))).toBe(false);
    expect(historyUrls.some(url => url.includes("season=2026"))).toBe(false);
    expect(resumed.api_football_history_stats?.error).toBeUndefined();
    expect(resumed.api_football_history_stats).toMatchObject({
      teams_total: 2,
      teams_requested: 1,
      requests_made: 2,
      teams_pending: 0,
      complete: true,
    });
    const homeRows = resumed.api_football_history?.filter(row => row["team_id"] === String(homeId)) ?? [];
    expect(homeRows).toHaveLength(10);
    expect(new Set(homeRows.map(row => String(row["external_id"]))).size).toBe(10);
    expect(homeRows.every(row => String(row["kickoff_at"]) >= "2025-01-01T00:00:00.000Z")).toBe(true);
    expect(homeRows.some(row => row["external_id"] === "9041" || row["external_id"] === "9042")).toBe(false);
    expect(JSON.parse(window.localStorage.getItem("moneyball.apiFootball.teamHistory.v4.2010") ?? "{}"))
      .toMatchObject({ complete: true, rows: expect.arrayContaining([expect.objectContaining({ external_id: "9040" })]) });
    // The old v3 record remains untouched and is no longer read by EUROPA v4.
    expect(JSON.parse(window.localStorage.getItem("moneyball.apiFootball.teamHistory.v3.2010") ?? "{}"))
      .toMatchObject({ complete: true, rows: cachedRecent, nextSeason: 2024 });
  });

  it("does not mark team history complete when an API request fails", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [],
        response: [futureFixture(10, "England", "Premier League", "Arsenal", "Chelsea")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: [leagueEntry(1010, "Premier League", "England", "League", true)],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(response({ errors: ["Too many requests"], response: [] }, 429))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16", KEY, true);

    expect(result.api_football_history_stats).toMatchObject({
      teams_total: 2,
      teams_requested: 1,
      teams_pending: 2,
      fixtures_received: 0,
      cached_teams: 0,
      complete: false,
      error: { code: "RATE_LIMIT" },
    });
  });

  it("downloads every odds page in one scan when the confirmed quota covers the full pagination", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = "2026-12-16";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [fixture(10, "England", "Premier League", "Arsenal", "Chelsea")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(100, 100))
      .mockResolvedValueOnce(oddsForAllBookmakers(10, 1, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(10, 2, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(10, 3, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(10, 4, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(10, 5, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(10, 6, 7))
      .mockResolvedValueOnce(oddsForAllBookmakers(10, 7, 7));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(date, KEY);

    expect(result.api_football_odds_pages_fetched).toBe(7);
    expect(result.api_football_odds_pages_total).toBe(7);
    expect(result.api_football_odds_complete).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(10);
    const requestedPages = fetchMock.mock.calls.slice(3).map(([url]) => new URL(String(url)).searchParams.get("page"));
    expect(requestedPages).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(hasPendingBrowserApiFootballOdds(date)).toBe(false);
    expect(window.localStorage.getItem("moneyball.apiFootball.oddsCursor.v1")).toBeNull();
  });

  it("keeps EUROPA tomorrow odds continuation isolated from today's EUROPA cursor", () => {
    saveBrowserApiFootballKey(KEY);
    const date = "2026-12-21";
    const tomorrowCursor = { date, nextPage: 3, pagesTotal: 6, pagesFetched: 2 };
    restoreBrowserApiFootballOddsCursor(tomorrowCursor, "europe_tomorrow");

    expect(snapshotBrowserApiFootballOddsCursor("europe_tomorrow")).toEqual(tomorrowCursor);
    expect(snapshotBrowserApiFootballOddsCursor("europe")).toBeNull();
    expect(hasPendingBrowserApiFootballOdds(date, "europe_tomorrow")).toBe(true);
    expect(hasPendingBrowserApiFootballOdds(date, "europe")).toBe(false);
    expect(window.localStorage.getItem("moneyball.apiFootball.europeTomorrowOddsCursor.v1")).not.toBeNull();
    expect(window.localStorage.getItem("moneyball.apiFootball.oddsCursor.v1")).toBeNull();
  });

  it("keeps GLOBAL odds continuation isolated from the existing EUROPA cursor", () => {
    saveBrowserApiFootballKey(KEY);
    const date = "2026-12-20";
    const globalCursor = { date, nextPage: 5, pagesTotal: 8, pagesFetched: 4 };
    restoreBrowserApiFootballOddsCursor(globalCursor, "global");

    expect(snapshotBrowserApiFootballOddsCursor("global")).toEqual(globalCursor);
    expect(snapshotBrowserApiFootballOddsCursor("europe")).toBeNull();
    expect(hasPendingBrowserApiFootballOdds(date, "global")).toBe(true);
    expect(hasPendingBrowserApiFootballOdds(date, "europe")).toBe(false);
    expect(window.localStorage.getItem("moneyball.apiFootball.globalOddsCursor.v1")).not.toBeNull();
    expect(window.localStorage.getItem("moneyball.apiFootball.oddsCursor.v1")).toBeNull();

    expect(reconcileBrowserApiFootballOddsCursor({
      date,
      status: "completed",
      notes: "Mecze: 18; API-Football: checked_partial; kursy strony: 3/8 (częściowo).",
      scope: "global",
    })).toBe(true);
    expect(snapshotBrowserApiFootballOddsCursor("global"))
      .toMatchObject({ date, nextPage: 4, pagesTotal: 8, pagesFetched: 3 });
    expect(snapshotBrowserApiFootballOddsCursor("europe")).toBeNull();
  });

  it("surfaces the GLOBAL cursor's own daily quota block without reading the EUROPA cursor", () => {
    saveBrowserApiFootballKey(KEY);
    const date = "2026-12-20";
    const cachedAt = Date.parse("2026-12-20T12:00:00.000Z");
    restoreBrowserApiFootballOddsCursor(
      { date, nextPage: 6, pagesTotal: 7, pagesFetched: 5 },
      "global",
    );
    window.localStorage.setItem("moneyball.apiFootball.accountStatus.v1", JSON.stringify({
      cachedAt,
      value: {
        plan: "Pro", subscription_active: true,
        requests_remaining: 0, requests_per_minute_remaining: 100,
      },
    }));
    expect(getBrowserApiFootballOddsContinuationState(
      date, cachedAt + 60_000, "global",
    )).toMatchObject({
      pending: true, nextPage: 6, pagesTotal: 7, blockedReason: "DAILY_LIMIT",
    });
    expect(getBrowserApiFootballOddsContinuationState(
      date, cachedAt + 60_000, "europe",
    )).toMatchObject({ pending: false, blockedReason: null });
  });

  it("rewinds a local odds cursor to the last partial page committed to D1", () => {
    saveBrowserApiFootballKey(KEY);
    const date = "2026-12-20";
    window.localStorage.setItem("moneyball.apiFootball.oddsCursor.v1", JSON.stringify({
      date, nextPage: 35, pagesTotal: 49, pagesFetched: 34,
    }));

    expect(reconcileBrowserApiFootballOddsCursor({
      date,
      status: "completed",
      notes: "Mecze: 18; API-Football: checked_partial; kursy strony: 24/47 (częściowo).",
    })).toBe(true);
    expect(JSON.parse(window.localStorage.getItem("moneyball.apiFootball.oddsCursor.v1") ?? "{}"))
      .toMatchObject({ date, nextPage: 25, pagesTotal: 47, pagesFetched: 24 });
  });

  it("does not rewind an odds cursor from a running or failed scan", () => {
    saveBrowserApiFootballKey(KEY);
    const date = "2026-12-20";
    const cursor = { date, nextPage: 35, pagesTotal: 49, pagesFetched: 34 };
    window.localStorage.setItem("moneyball.apiFootball.oddsCursor.v1", JSON.stringify(cursor));

    expect(reconcileBrowserApiFootballOddsCursor({
      date, status: "started", notes: null,
    })).toBe(false);
    expect(reconcileBrowserApiFootballOddsCursor({
      date, status: "failed", notes: "API-Football: checked_partial; kursy strony: 24/47 (częściowo).",
    })).toBe(false);
    expect(snapshotBrowserApiFootballOddsCursor()).toEqual(cursor);
  });

  it("restores the odds cursor when the D1 commit is rejected", () => {
    saveBrowserApiFootballKey(KEY);
    const date = "2026-12-20";
    const committed = { date, nextPage: 25, pagesTotal: 47, pagesFetched: 24 };
    window.localStorage.setItem("moneyball.apiFootball.oddsCursor.v1", JSON.stringify(committed));
    const snapshot = snapshotBrowserApiFootballOddsCursor();

    restoreBrowserApiFootballOddsCursor({ date, nextPage: 35, pagesTotal: 49, pagesFetched: 34 });
    restoreBrowserApiFootballOddsCursor(snapshot);

    expect(snapshotBrowserApiFootballOddsCursor()).toEqual(committed);
  });

  it("explains a pending odds cursor when the cached daily quota is exhausted", () => {
    saveBrowserApiFootballKey(KEY);
    const date = "2026-12-20";
    window.localStorage.setItem("moneyball.apiFootball.oddsCursor.v1", JSON.stringify({
      date, nextPage: 6, pagesTotal: 7, pagesFetched: 5,
    }));
    window.localStorage.setItem("moneyball.apiFootball.accountStatus.v1", JSON.stringify({
      cachedAt: Date.parse("2026-12-20T12:00:00.000Z"),
      value: {
        plan: "Pro", subscription_active: true,
        requests_remaining: 0, requests_per_minute_remaining: 100,
      },
    }));
    expect(getBrowserApiFootballOddsContinuationState(date, Date.parse("2026-12-20T12:01:00.000Z")))
      .toMatchObject({ pending: true, nextPage: 6, pagesTotal: 7, blockedReason: "DAILY_LIMIT" });
  });

  it("marks a minute quota block temporarily and releases it after a safe wait", () => {
    saveBrowserApiFootballKey(KEY);
    const date = "2026-12-20";
    const cachedAt = Date.parse("2026-12-20T12:00:00.000Z");
    window.localStorage.setItem("moneyball.apiFootball.oddsCursor.v1", JSON.stringify({
      date, nextPage: 6, pagesTotal: 7, pagesFetched: 5,
    }));
    window.localStorage.setItem("moneyball.apiFootball.accountStatus.v1", JSON.stringify({
      cachedAt,
      value: {
        plan: "Pro", subscription_active: true,
        requests_remaining: 50, requests_per_minute_remaining: 0,
      },
    }));
    expect(getBrowserApiFootballOddsContinuationState(date, cachedAt + 30_000).blockedReason).toBe("MINUTE_LIMIT");
    expect(getBrowserApiFootballOddsContinuationState(date, cachedAt + 66_000).blockedReason).toBeNull();
  });

  it("resumes a partial odds scan at the next page instead of repeating page one", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = "2026-12-16";
    const firstFetch = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [fixture(10, "England", "Premier League", "Arsenal", "Chelsea")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(1, 1))
      .mockResolvedValueOnce(oddsForAllBookmakers(10, 1, 2));
    vi.stubGlobal("fetch", firstFetch);

    const first = await prepareBrowserApiFootballScanInput(date);
    expect(first.api_football_odds_pages_fetched).toBe(1);
    expect(first.api_football_odds_pages_total).toBe(2);
    expect(first.api_football_odds_complete).toBe(false);
    expect(hasPendingBrowserApiFootballOdds(date)).toBe(true);
    expect(JSON.parse(window.localStorage.getItem("moneyball.apiFootball.oddsCursor.v1") ?? "{}")).toMatchObject({
      date, nextPage: 2, pagesTotal: 2, pagesFetched: 1,
    });

    // A resumed attempt must refresh the account quota, not reuse an old per-minute counter.
    const secondFetch = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [], response: [fixture(10, "England", "Premier League", "Arsenal", "Chelsea")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(2, 2))
      .mockResolvedValueOnce(oddsForAllBookmakers(10, 2, 2));
    vi.stubGlobal("fetch", secondFetch);

    const second = await prepareBrowserApiFootballScanInput(date);
    const [resumedOddsUrl] = secondFetch.mock.calls[2] as [string, RequestInit];
    expect(String(resumedOddsUrl)).toContain("page=2");
    expect(String(resumedOddsUrl)).not.toContain("bookmaker=");
    expect(second.api_football_odds_pages_fetched).toBe(2);
    expect(second.api_football_odds_pages_total).toBe(2);
    expect(second.api_football_odds_complete).toBe(true);
    expect(hasPendingBrowserApiFootballOdds(date)).toBe(false);
    expect(window.localStorage.getItem("moneyball.apiFootball.oddsCursor.v1")).toBeNull();
  });

  it("reuses the cached season catalogue and short-lived account quota cache without a catalogue request", async () => {
    saveBrowserApiFootballKey(KEY);
    const firstFetch = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [fixture(10, "England", "Premier League")], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse())
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }));
    vi.stubGlobal("fetch", firstFetch);
    const first = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(first.api_football_fixtures_eligible).toBe(1);
    expect(first.api_football_bookmakers_catalog_status).toBe("not_checked");
    expect(firstFetch).toHaveBeenCalledTimes(4);

    const secondFetch = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [fixture(10, "England", "Premier League")], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }));
    vi.stubGlobal("fetch", secondFetch);
    const second = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(second.api_football_fixtures_eligible).toBe(1);
    expect(second.api_football_filter_diagnostics!.catalog_cache_hits).toBe(1);
    expect(second.api_football_bookmakers_catalog_status).toBe("not_checked");
    expect(second.api_football_account?.plan).toBe("Pro");
    expect(secondFetch).toHaveBeenCalledTimes(2);
  });

  it("uses a validated stale bookmaker catalogue without spending an odds request", async () => {
    saveBrowserApiFootballKey(KEY);
    window.localStorage.setItem("moneyball.apiFootball.bookmakers.v1", JSON.stringify({
      cachedAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
      entries: [
        { id: 6, name: "Bwin" },
        { id: 16, name: "Unibet" },
        { id: 10, name: "Ladbrokes" },
      ],
    }));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [],
        response: [fixture(10, "England", "Premier League")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: [leagueEntry(1010, "Premier League", "England")],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(result.api_football_bookmakers_catalog_status).toBe("stale");
    expect(result.api_football_bookmakers_catalog.map(entry => entry.name)).toEqual(["Bwin", "Unibet", "Ladbrokes"]);
    expect(result.api_football_bookmakers_catalog_error).toBeUndefined();
    expect(result.api_football_bookmaker_queries?.map(query => [query.name, query.status])).toEqual([
      ["Wszyscy bukmacherzy", "empty"],
    ]);
  });

  it("does not issue odds queries when the account daily quota is exhausted", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [fixture(10, "England", "Premier League")], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: {
          subscription: { plan: "Free", active: true },
          requests: { current: 100, limit_day: 100 },
        },
      }, 200, { "X-RateLimit-Remaining": "0" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.api_football_account?.requests_remaining).toBe(0);
    expect(result.api_football_bookmaker_queries?.map(query => query.status)).toEqual(["skipped_quota"]);
    expect(result.api_football_odds).toEqual([]);
    expect(result.api_football_odds_complete).toBe(false);
  });

  it("uses the last available daily API request for all bookmakers instead of a catalogue refresh", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [fixture(10, "England", "Premier League")], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(1, 5))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(result.api_football_account?.requests_remaining).toBe(1);
    expect(result.api_football_bookmakers_catalog_status).toBe("not_checked");
    expect(result.api_football_bookmaker_queries?.map(query => query.status)).toEqual(["empty"]);
    expect(result.api_football_odds).toEqual([]);
    expect(result.api_football_odds_complete).toBe(true);
  });

  it("uses the remaining API quota on one paginated all-bookmaker odds request", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [fixture(10, "England", "Premier League")], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1010, "Premier League", "England", "League", true)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(1, 2))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const [firstOddsUrl] = fetchMock.mock.calls[3] as [string, RequestInit];
    expect(String(firstOddsUrl)).toContain("/odds?");
    expect(String(firstOddsUrl)).not.toContain("bookmaker=");
    expect(result.api_football_bookmaker_queries?.map(query => query.status)).toEqual(["empty"]);
    expect(result.api_football_odds).toEqual([]);
    expect(result.api_football_odds_complete).toBe(true);
  });

  it("does not spend a fixture-ID odds probe when the league explicitly has no odds coverage", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = brusselsDateKey();
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(812, "England", "Premier League", "Chelsea", "Aston Villa"),
      fixture: { id: 812, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({
        errors: [], response: [leagueEntry(1812, "Premier League", "England", "League", false)],
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(date, KEY);

    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/predictions?fixture=812");
    expect(fetchMock.mock.calls.some(call => String(call[0]).includes("/odds?fixture=812"))).toBe(false);
    expect(result.api_football_odds_fixture_probes).toMatchObject({
      candidates: 0,
      attempted: 0,
      returned: 0,
      empty: 0,
    });
  });

  it("probes a missing future fixture by ID when league odds coverage is unknown", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = brusselsDateKey();
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(810, "England", "Premier League", "Chelsea", "Aston Villa"),
      fixture: { id: 810, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const targetedOdds = response({
      errors: [],
      response: [{
        fixture: { id: 810, date: futureKickoff },
        teams: { home: { name: "Chelsea" }, away: { name: "Aston Villa" } },
        update: new Date().toISOString(),
        bookmakers: [{
          id: 3,
          name: "Bet365",
          bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.05" }] }],
        }],
      }],
      paging: { current: 1, total: 1 },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1810, "Premier League", "England")], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(targetedOdds)
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(date, KEY);

    expect(String(fetchMock.mock.calls[3]?.[0])).toContain("/odds?date=");
    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/odds?fixture=810");
    expect(result.api_football_odds).toHaveLength(1);
    expect((result.api_football_odds[0]?.["bookmakers"] as Array<Record<string, unknown>>)[0]?.["name"]).toBe("Bet365");
    expect(result.api_football_odds_fixture_probes).toMatchObject({
      candidates: 1,
      attempted: 1,
      returned: 1,
      empty: 0,
      bookmaker_rows: 1,
      pages_fetched: 1,
      pages_total: 1,
      skipped_cooldown: 0,
      skipped_quota: 0,
    });
    expect(result.api_football_odds_complete).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(window.localStorage.getItem("moneyball.apiFootball.fixtureOddsProbe.v1")).toContain(futureKickoff.slice(0, 10) + ":810");
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("re-probes a future fixture when a fresh bookmaker update contains only unsupported markets", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = brusselsDateKey();
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(820, "England", "Premier League", "Chelsea", "Aston Villa"),
      fixture: { id: 820, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const recentUnsupportedOdds = response({
      errors: [],
      response: [{
        fixture: { id: 820, date: futureKickoff },
        teams: { home: { name: "Chelsea" }, away: { name: "Aston Villa" } },
        update: new Date().toISOString(),
        bookmakers: [{
          id: 3,
          name: "Bet365",
          bets: [{ id: 6, name: "Asian Handicap", values: [{ value: "Home -0.75", odd: "1.90" }] }],
        }],
      }],
      paging: { current: 1, total: 1 },
    });
    const targetedOdds = response({
      errors: [],
      response: [{
        fixture: { id: 820, date: futureKickoff },
        teams: { home: { name: "Chelsea" }, away: { name: "Aston Villa" } },
        update: new Date().toISOString(),
        bookmakers: [{
          id: 3,
          name: "Bet365",
          bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.05" }] }],
        }],
      }],
      paging: { current: 1, total: 1 },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1820, "Premier League", "England")], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(recentUnsupportedOdds)
      .mockResolvedValueOnce(targetedOdds)
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(date, KEY);

    expect(String(fetchMock.mock.calls[3]?.[0])).toContain("/odds?date=");
    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/odds?fixture=820");
    expect(result.api_football_odds_fixture_probes).toMatchObject({
      candidates: 1,
      attempted: 1,
      returned: 1,
      bookmaker_rows: 1,
    });
    expect(result.api_football_odds_complete).toBe(true);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("preserves the six-hour quote freshness window for GLOBAL", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = brusselsDateKey();
    const fixtureId = 822;
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(fixtureId, "United States", "Major League Soccer", "Inter Miami", "LA Galaxy", "League"),
      fixture: { id: fixtureId, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const fourHoursOldOdds = response({
      errors: [],
      response: [{
        fixture: { id: fixtureId, date: futureKickoff },
        teams: { home: { name: "Inter Miami" }, away: { name: "LA Galaxy" } },
        update: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
        bookmakers: [{
          id: 6,
          name: "Bwin",
          bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.10" }] }],
        }],
      }],
      paging: { current: 1, total: 1 },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1822, "Major League Soccer", "United States", "League", true)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(fourHoursOldOdds);
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(date, KEY, false, "global");

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/odds?fixture=822"))).toBe(false);
    expect(result.api_football_odds_fixture_probes).toMatchObject({
      candidates: 0,
      attempted: 0,
    });
    expect(result.api_football_odds_complete).toBe(true);
  });

  it("re-probes EUROPA quotes older than three hours", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = brusselsDateKey();
    const fixtureId = 823;
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(fixtureId, "England", "Premier League", "Chelsea", "Aston Villa"),
      fixture: { id: fixtureId, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const fourHoursOldOdds = response({
      errors: [],
      response: [{
        fixture: { id: fixtureId, date: futureKickoff },
        teams: { home: { name: "Chelsea" }, away: { name: "Aston Villa" } },
        update: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
        bookmakers: [{
          id: 6,
          name: "Bwin",
          bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.10" }] }],
        }],
      }],
      paging: { current: 1, total: 1 },
    });
    const refreshedOdds = response({
      errors: [],
      response: [{
        fixture: { id: fixtureId, date: futureKickoff },
        teams: { home: { name: "Chelsea" }, away: { name: "Aston Villa" } },
        update: new Date().toISOString(),
        bookmakers: [{
          id: 6,
          name: "Bwin",
          bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.05" }] }],
        }],
      }],
      paging: { current: 1, total: 1 },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1823, "Premier League", "England", "League", true)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(fourHoursOldOdds)
      .mockResolvedValueOnce(refreshedOdds)
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(date, KEY, false, "europe");

    expect(String(fetchMock.mock.calls[4]?.[0])).toContain("/odds?fixture=823");
    expect(result.api_football_odds_fixture_probes).toMatchObject({
      candidates: 1,
      attempted: 1,
      returned: 1,
    });
    expect(result.api_football_odds[0]?.["update"]).toBeDefined();
    expect(result.api_football_odds_complete).toBe(true);
  });

  it("does not re-probe when the newest fresh snapshot contains a supported market price", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = brusselsDateKey();
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(821, "England", "Premier League", "Chelsea", "Aston Villa"),
      fixture: { id: 821, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const recentSupportedOdds = response({
      errors: [],
      response: [{
        fixture: { id: 821, date: futureKickoff },
        teams: { home: { name: "Chelsea" }, away: { name: "Aston Villa" } },
        update: new Date().toISOString(),
        bookmakers: [{
          id: 3,
          name: "Bet365",
          bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.05" }] }],
        }],
      }],
      paging: { current: 1, total: 1 },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1821, "Premier League", "England")], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(recentSupportedOdds)
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(date, KEY);

    expect(fetchMock.mock.calls.some(call => String(call[0]).includes("/odds?fixture=821"))).toBe(false);
    expect(result.api_football_odds_fixture_probes).toMatchObject({
      candidates: 0,
      attempted: 0,
    });
    expect(result.api_football_odds_complete).toBe(true);
  });

  it("does not probe a fixture when the league explicitly says odds are unavailable", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = brusselsDateKey();
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(814, "England", "Premier League", "Chelsea", "Aston Villa"),
      fixture: { id: 814, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1814, "Premier League", "England", "League", false)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(date, KEY);

    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/odds?fixture="))).toBe(false);
    expect(result.api_football_odds_fixture_probes).toMatchObject({
      candidates: 0,
      attempted: 0,
      returned: 0,
    });
    expect(result.api_football_odds_complete).toBe(true);
  });

  it("does not stamp an older date-feed bookmaker price with a newer fixture-probe timestamp", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = brusselsDateKey();
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(813, "England", "Premier League", "Chelsea", "Aston Villa"),
      fixture: { id: 813, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const staleDateOdds = response({
      errors: [],
      response: [{
        fixture: { id: 813, date: futureKickoff },
        teams: { home: { name: "Chelsea" }, away: { name: "Aston Villa" } },
        update: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(),
        bookmakers: [{
          id: 99,
          name: "StaleBook",
          bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "1.80" }] }],
        }],
      }],
      paging: { current: 1, total: 1 },
    });
    const freshUpdate = new Date().toISOString();
    const freshFixtureOdds = response({
      errors: [],
      response: [{
        fixture: { id: 813, date: futureKickoff },
        teams: { home: { name: "Chelsea" }, away: { name: "Aston Villa" } },
        update: freshUpdate,
        bookmakers: [{
          id: 3,
          name: "FreshBook",
          bets: [{ id: 1, name: "Match Winner", values: [{ value: "Home", odd: "2.05" }] }],
        }],
      }],
      paging: { current: 1, total: 1 },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1813, "Premier League", "England", "League", true)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(staleDateOdds)
      .mockResolvedValueOnce(freshFixtureOdds)
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(date, KEY);

    const books = result.api_football_odds[0]?.["bookmakers"] as Array<Record<string, unknown>>;
    expect(books.map(book => book["name"])).toEqual(["FreshBook"]);
    expect(result.api_football_odds[0]?.["update"]).toBe(freshUpdate);
    expect(result.api_football_odds_fixture_probes).toMatchObject({ attempted: 1, returned: 1, bookmaker_rows: 1 });
  });

  it("does not repeat a fixture-specific odds lookup during its fifteen-minute cooldown", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = brusselsDateKey();
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(811, "England", "Premier League", "Chelsea", "Aston Villa"),
      fixture: { id: 811, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    window.localStorage.setItem("moneyball.apiFootball.fixtureOddsProbe.v1", JSON.stringify({
      version: 1,
      attemptedAt: { [futureKickoff.slice(0, 10) + ":811"]: Date.now() - 5 * 60 * 1000 },
    }));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1811, "Premier League", "England", "League", true)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 7))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(date, KEY);

    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/odds?fixture="))).toBe(false);
    expect(result.api_football_odds_fixture_probes).toMatchObject({
      candidates: 1,
      attempted: 0,
      returned: 0,
      empty: 0,
      skipped_cooldown: 1,
      skipped_quota: 0,
    });
  });

  it("reserves daily and per-minute quota before probing missing fixture odds", async () => {
    saveBrowserApiFootballKey(KEY);
    const date = brusselsDateKey();
    const futureKickoff = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const upcoming = {
      ...fixture(812, "England", "Premier League", "Chelsea", "Aston Villa"),
      fixture: { id: 812, date: futureKickoff, status: { short: "NS", long: "Not Started" } },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ errors: [], response: [upcoming], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(response({ errors: [], response: [leagueEntry(1812, "Premier League", "England", "League", true)], paging: { current: 1, total: 1 } }))
      .mockResolvedValueOnce(accountResponse(7_490, 2))
      .mockResolvedValueOnce(response({ errors: [], response: [], paging: { current: 1, total: 1 } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput(date, KEY);

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/odds?fixture="))).toBe(false);
    expect(result.api_football_odds_fixture_probes).toMatchObject({
      candidates: 1,
      attempted: 0,
      skipped_quota: 1,
    });
    expect(result.api_football_odds_complete).toBe(true);
  });

  it("does not spend odds calls when the date has no eligible European senior fixtures", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: [],
        response: [fixture(10, "USA", "Major League Soccer")],
        results: 1,
        paging: { current: 1, total: 1 },
      }))
      .mockResolvedValueOnce(response({
        errors: [],
        response: [leagueEntry(1010, "Major League Soccer", "USA")],
        paging: { current: 1, total: 1 },
      }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.api_football_fixtures_total).toBe(1);
    expect(result.api_football_fixtures_eligible).toBe(0);
    expect(result.api_football_fixtures).toEqual([]);
    expect(result.api_football_filter_diagnostics!.reasons["non_europe_country"]).toBe(1);
    expect(result.api_football_odds).toEqual([]);
    expect(result.api_football_odds_complete).toBe(true);
  });

  it("reports a provider firewall/rate-limit response on the league catalogue without leaking the key", async () => {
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
    expect(result.api_football_fixture_error?.code).toBe("RATE_LIMIT");
    expect(result.api_football_fixtures_total).toBe(1);
    expect(result.api_football_fixtures_eligible).toBe(0);
    expect(result.api_football_filter_diagnostics!.reasons["missing_league_catalog"]).toBe(1);
    expect(result.api_football_filter_diagnostics!.samples).toEqual(
      expect.arrayContaining([expect.objectContaining({
        league_id: "1010",
        season: 2026,
        reason: "missing_league_catalog",
      })]),
    );
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("retries one transient 503 on the fixture endpoint and proceeds when the provider recovers", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        errors: { message: "temporarily unavailable" },
        response: [],
      }, 503))
      .mockResolvedValueOnce(response({ errors: [], response: [] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.api_football_fixture_error).toBeUndefined();
    expect(result.api_football_fixtures_total).toBe(0);
    expect(result.api_football_odds_complete).toBe(true);
  });

  it("stops after one retry when the API-Football fixture endpoint remains unavailable", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(response({
      errors: { message: "temporarily unavailable" },
      response: [],
    }, 503)));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.api_football_fixture_error?.code).toBe("PROVIDER_ERROR");
    expect(result.api_football_fixture_error?.http_status).toBe(503);
    expect(result.api_football_fixtures).toEqual([]);
  });

  it("does not retry API-Football quota responses", async () => {
    saveBrowserApiFootballKey(KEY);
    const fetchMock = vi.fn().mockResolvedValueOnce(response({
      errors: ["Too many requests"],
      response: [],
    }, 429));
    vi.stubGlobal("fetch", fetchMock);

    const result = await prepareBrowserApiFootballScanInput("2026-12-16");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(result.api_football_fixture_error?.code).toBe("RATE_LIMIT");
    expect(result.api_football_fixture_error?.http_status).toBe(429);
  });

  it("fails safely when the user has not saved a key", async () => {
    await expect(prepareBrowserApiFootballScanInput("2026-12-16")).rejects.toThrow("Zapisz swój klucz");
  });

  it("clears the odds-page cursor when the API key changes", () => {
    saveBrowserApiFootballKey(KEY);
    window.localStorage.setItem("moneyball.apiFootball.oddsCursor.v1", JSON.stringify({
      date: "2026-12-16", nextPage: 2, pagesTotal: 3, pagesFetched: 1,
    }));
    window.localStorage.setItem("moneyball.apiFootball.europeTomorrowOddsCursor.v1", JSON.stringify({
      date: "2026-12-17", nextPage: 3, pagesTotal: 4, pagesFetched: 2,
    }));
    saveBrowserApiFootballKey(KEY + "different");
    expect(window.localStorage.getItem("moneyball.apiFootball.oddsCursor.v1")).toBeNull();
    expect(window.localStorage.getItem("moneyball.apiFootball.europeTomorrowOddsCursor.v1")).toBeNull();
  });

  it("formats the current date using the Brussels timezone", () => {
    expect(brusselsDateKey(new Date("2026-12-16T23:30:00.000Z"))).toBe("2026-12-17");
  });
});


describe("EUROPA optional browser history target filtering", () => {
  const now = Date.parse("2027-01-01T17:00:00+01:00");

  function historyTarget(id: number, status: string, kickoff: string) {
    return {
      fixture: { id, date: kickoff, status: { short: status } },
      league: { id: id + 100, season: 2026, name: "Premier League", country: "England" },
      teams: {
        home: { id: id + 200, name: "Home FC" },
        away: { id: id + 300, name: "Away FC" },
      },
    };
  }

  it("only requests history for future Not Started and same-day TBD fixtures", () => {
    const input = [
      historyTarget(1, "NS", "2027-01-01T20:00:00+01:00"),
      historyTarget(2, "NS", "2027-01-01T12:00:00+01:00"),
      historyTarget(3, "FT", "2027-01-01T12:00:00+01:00"),
      historyTarget(4, "1H", "2027-01-01T18:00:00+01:00"),
      historyTarget(5, "TBD", "2027-01-01T00:00:00+01:00"),
      historyTarget(6, "TBD", "2026-12-31T00:00:00+01:00"),
      historyTarget(7, "PST", "2027-01-01T20:00:00+01:00"),
    ];

    expect(filterUpcomingEuropeanHistoryFixtures(input, now).map(row =>
      Number((row["fixture"] as Record<string, unknown>)["id"]),
    )).toEqual([1, 5]);
  });

  it("does not call history targets for an empty or malformed fixture list", () => {
    expect(filterUpcomingEuropeanHistoryFixtures([], now)).toEqual([]);
    expect(filterUpcomingEuropeanHistoryFixtures([
      { fixture: { date: "not-a-date", status: { short: "NS" } } },
      { fixture: { date: "2027-01-01T20:00:00+01:00" } },
    ], now)).toEqual([]);
  });
});
