import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding, D1Statement } from "./d1-auth";
import { runD1EuropeanArchiveBatch } from "./d1-european-season-archive";
import {
  parseEuropeanArchiveLeagueSeasons,
  europeanArchiveLeagueCatalogPath,
  europeanArchiveFixturesPath,
  europeanArchiveRetryAt,
  parseEuropeanArchiveFixtures,
  parseEuropeanArchiveStandings,
  parseEuropeanArchiveFixtureStatistics,
  EUROPEAN_ARCHIVE_CRON,
  EUROPEAN_ARCHIVE_API_REQUESTS_PER_RUN,
  EUROPEAN_ARCHIVE_CATALOG_ORDER,
  EUROPEAN_ARCHIVE_SEASON_IMPORT_ORDER,
  EUROPEAN_ARCHIVE_STANDINGS_IMPORT_ORDER,
} from "./d1-european-season-archive";

describe("European archive shared API-Football cooldown", () => {
  it("does not issue catalogue, fixture, standings or xG API requests while a shared cooldown is active", async () => {
    const now = new Date("2026-12-20T10:00:00.000Z");
    const blockedUntil = "2026-12-20T10:30:00.000Z";
    const fetchMock = async () => {
      throw new Error("API-Football must not be called while the shared cooldown is active.");
    };

    const db = {
      prepare(query: string) {
        const statement = {
          bind() {
            return this;
          },
          async first<T>() {
            if (query.includes("SELECT blocked_until_ms")) {
              return {
                blocked_until_ms: Date.parse(blockedUntil),
                source: "results_sync",
                failure_code: "RATE_LIMIT",
              } as T;
            }
            return null;
          },
          async all<T>() {
            return { results: [] as T[], success: true };
          },
          async run() {
            return { success: true };
          },
        };
        return statement as unknown as D1Statement;
      },
      async batch() {
        return [];
      },
    } as unknown as D1DatabaseBinding;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const result = await runD1EuropeanArchiveBatch({
        DB: db,
        API_FOOTBALL_KEY: "test-key",
      }, now);
      expect(result).toMatchObject({
        ok: true,
        api_requests: 0,
        api_football_deferred: true,
        api_football_cooldown_until: blockedUntil,
        api_football_cooldown_source: "results_sync",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("European league season archive parsing", () => {
  it("backfills up to 480 archive requests per day with a bounded 500 ms inter-request gap", () => {
    expect(EUROPEAN_ARCHIVE_CRON).toBe("5,20,35,50 * * * *");
    expect(EUROPEAN_ARCHIVE_API_REQUESTS_PER_RUN).toBe(5);
    expect(EUROPEAN_ARCHIVE_API_REQUESTS_PER_RUN * 4 * 24).toBe(480);
  });
  it("prioritizes newest catalog season before older catalog backlog", () => {
    expect(EUROPEAN_ARCHIVE_CATALOG_ORDER).toBe("season DESC");
  });
  it("prioritizes current and newest league seasons before older archive backlog", () => {
    expect(EUROPEAN_ARCHIVE_SEASON_IMPORT_ORDER).toBe("is_current DESC,season DESC,COALESCE(last_synced_at,''),league_id");
    expect(EUROPEAN_ARCHIVE_STANDINGS_IMPORT_ORDER).toBe("is_current DESC,season DESC,COALESCE(standings_synced_at,''),league_id");
  });

  it("retries per-minute throttles sooner than exhausted daily quota", () => {
    const now = new Date("2026-12-20T12:00:00.000Z");
    expect(europeanArchiveRetryAt(
      "RATE_LIMIT",
      "You have exceeded the limit of requests per minute of your subscription.",
      now,
    )).toBe("2026-12-20T12:30:00.000Z");
    expect(europeanArchiveRetryAt(
      "RATE_LIMIT",
      "Daily request allowance exhausted.",
      now,
    )).toBe("2026-12-21T00:00:00.000Z");
    expect(europeanArchiveRetryAt("PROVIDER_ERROR", null, now))
      .toBe("2026-12-20T18:00:00.000Z");
  });

  it("queries the /leagues catalogue by season without the unsupported page parameter", () => {
    expect(europeanArchiveLeagueCatalogPath(2024)).toBe("/leagues?season=2024");
    expect(europeanArchiveLeagueCatalogPath(2025)).toBe("/leagues?season=2025");
    expect(() => europeanArchiveLeagueCatalogPath(2023)).toThrow("INVALID_EUROPEAN_ARCHIVE_SEASON");
  });

  it("queries the full season fixture catalogue without the unsupported page parameter", () => {
    expect(europeanArchiveFixturesPath(39, 2024))
      .toBe("/fixtures?league=39&season=2024&timezone=Europe%2FBrussels");
    expect(europeanArchiveFixturesPath(39, 2024)).not.toContain("page=");
    expect(() => europeanArchiveFixturesPath(0, 2024)).toThrow("INVALID_EUROPEAN_ARCHIVE_LEAGUE_ID");
    expect(() => europeanArchiveFixturesPath(39, 2023)).toThrow("INVALID_EUROPEAN_ARCHIVE_SEASON");
  });

  it("archives European leagues plus approved Global leagues and cups with xG-capable fixture scope", () => {
    const rows = parseEuropeanArchiveLeagueSeasons([
      {
        league: { id: 78, name: "Bundesliga", type: "League" },
        country: { name: "Germany", code: "DE" },
        seasons: [
          { year: 2024, start: "2024-08-23", end: "2025-05-17", current: false, coverage: { fixtures: { events: true, lineups: false }, standings: true } },
          { year: 2025, start: "2025-08-22", end: "2026-05-16", current: false, coverage: { fixtures: true, standings: true } },
        ],
      },
      {
        league: { id: 1, name: "DFB Pokal", type: "Cup" },
        country: { name: "Germany", code: "DE" },
        seasons: [{ year: 2024, coverage: { fixtures: true } }],
      },
      {
        league: { id: 2, name: "Bundesliga Women", type: "League" },
        country: { name: "Germany", code: "DE" },
        seasons: [{ year: 2024, coverage: { fixtures: true } }],
      },
      {
        league: { id: 3, name: "MLS", type: "League" },
        country: { name: "United States", code: "US" },
        seasons: [{ year: 2024, coverage: { fixtures: true } }],
      },
    ], 2024);

    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.league_id === 78)).toMatchObject({
      league_id: 78,
      season: 2024,
      league_name: "Bundesliga",
      country: "Germany",
      fixtures_coverage: true,
      standings_coverage: true,
    });
    expect(rows.find((row) => row.league_id === 1)).toBeUndefined();
    expect(rows.find((row) => row.league_id === 3)).toMatchObject({
      league_id: 3,
      league_name: "MLS",
      country: "United States",
      fixtures_coverage: true,
      standings_coverage: false,
    });
    expect(rows.some((row) => row.league_id === 2)).toBe(false);
  });

  it("stores fixture identities, scores and match metadata without importing excluded teams", () => {
    const leagueSeason = {
      league_id: 78,
      season: 2024,
      league_name: "Bundesliga",
      country: "Germany",
      country_code: "DE",
      season_start: "2024-08-23",
      season_end: "2025-05-17",
      is_current: false,
      fixtures_coverage: true,
      standings_coverage: true,
    };
    const fixtures = parseEuropeanArchiveFixtures([
      {
        fixture: {
          id: 12345,
          date: "2024-08-23T18:30:00+00:00",
          referee: "Referee Name",
          venue: { name: "Stadium", city: "Berlin" },
          status: { short: "FT", long: "Match Finished", elapsed: 90 },
        },
        league: { id: 78, season: 2024, name: "Bundesliga", country: "Germany", round: "Regular Season - 1" },
        teams: {
          home: { id: 10, name: "Bayern Munich" },
          away: { id: 11, name: "Borussia Dortmund" },
        },
        goals: { home: 2, away: 1 },
        score: { halftime: { home: 1, away: 0 }, fulltime: { home: 2, away: 1 } },
      },
      {
        fixture: { id: 12346, date: "2024-08-24T18:30:00+00:00", status: { short: "FT" } },
        league: { id: 78, season: 2024, name: "Bundesliga", country: "Germany" },
        teams: { home: { name: "Bayern Munich U19" }, away: { name: "Borussia Dortmund U19" } },
        goals: { home: 1, away: 0 },
      },
    ], leagueSeason);

    expect(fixtures).toHaveLength(1);
    expect(fixtures[0]).toMatchObject({
      fixture_id: 12345,
      league_id: 78,
      season: 2024,
      status_short: "FT",
      home_team: "Bayern Munich",
      away_team: "Borussia Dortmund",
      home_score: 2,
      away_score: 1,
      halftime_home: 1,
      halftime_away: 0,
      venue_name: "Stadium",
      referee: "Referee Name",
    });
    expect(fixtures[0]!.kickoff_at).toBe("2024-08-23T18:30:00.000Z");
  });

  it("imports a provider-confirmed Global fixture and keeps its paired xG statistics parseable", () => {
    const leagueSeason = {
      league_id: 253,
      season: 2026,
      league_name: "MLS",
      country: "United States",
      country_code: "US",
      season_start: "2026-02-20",
      season_end: "2026-11-07",
      is_current: true,
      fixtures_coverage: true,
      standings_coverage: false,
    };
    const fixtures = parseEuropeanArchiveFixtures([{
      fixture: { id: 88001, date: "2026-10-12T23:00:00Z", status: { short: "FT", long: "Match Finished" } },
      league: { id: 253, season: 2026, name: "MLS", country: "United States", type: "League" },
      teams: { home: { id: 10, name: "Inter Miami" }, away: { id: 11, name: "LAFC" } },
      goals: { home: 2, away: 1 },
      score: { fulltime: { home: 2, away: 1 } },
    }], leagueSeason);
    expect(fixtures).toHaveLength(1);
    expect(fixtures[0]).toMatchObject({
      fixture_id: 88001, league_id: 253,
      home_team: "Inter Miami", away_team: "LAFC",
      fulltime_home: 2, fulltime_away: 1,
    });
    const stats = parseEuropeanArchiveFixtureStatistics([
      { team: { id: 10 }, statistics: [{ type: "Expected Goals", value: "2.13" }] },
      { team: { id: 11 }, statistics: [{ type: "Expected Goals", value: "0.91" }] },
    ], 10, 11);
    expect(stats).toEqual({ home_expected_goals: 2.13, away_expected_goals: 0.91, status: "available" });
  });

  it("keeps unknown coverage separate from a confirmed unsupported season", () => {
    const rows = parseEuropeanArchiveLeagueSeasons([
      {
        league: { id: 135, name: "2. Bundesliga", type: "League" },
        country: { name: "Germany", code: "DE" },
        seasons: [{ year: 2024, coverage: { fixtures: false, standings: false } }],
      },
    ], 2024);
    expect(rows[0]?.fixtures_coverage).toBe(false);
  });

  it("parses historical league table positions and standings metrics", () => {
    const leagueSeason = {
      league_id: 78,
      season: 2024,
      league_name: "Bundesliga",
      country: "Germany",
      country_code: "DE",
      season_start: "2024-08-23",
      season_end: "2025-05-17",
      is_current: false,
      fixtures_coverage: true,
      standings_coverage: true,
    };
    const rows = parseEuropeanArchiveStandings([
      {
        league: {
          id: 78,
          season: 2024,
          standings: [[
            {
              rank: 1,
              team: { id: 10, name: "Bayern Munich" },
              points: 76,
              goalsDiff: 45,
              group: "Regular Season",
              form: "WWDWW",
              description: "Promotion - Champions League (League phase)",
              update: "2025-05-17T17:00:00+00:00",
              all: {
                played: 34, win: 23, draw: 7, lose: 4,
                goals: { for: 85, against: 40 },
              },
            },
            {
              rank: 2,
              team: { id: 11, name: "Borussia Dortmund U19" },
              points: 60,
              goalsDiff: 20,
              all: { played: 34, win: 18, draw: 6, lose: 10, goals: { for: 60, against: 40 } },
            },
          ]],
        },
      },
    ], leagueSeason);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      league_id: 78,
      season: 2024,
      group_name: "Regular Season",
      rank: 1,
      team_id: 10,
      team_name: "Bayern Munich",
      points: 76,
      goals_diff: 45,
      played: 34,
      wins: 23,
      draws: 7,
      loses: 4,
      goals_for: 85,
      goals_against: 40,
      form: "WWDWW",
    });
  });

  it("parses expected goals by team ID, accepts decimal strings and ignores response ordering", () => {
    const parsed = parseEuropeanArchiveFixtureStatistics([
      { team: { id: 11, name: "Away" }, statistics: [{ type: "Expected Goals", value: "0.64" }] },
      { team: { id: 10, name: "Home" }, statistics: [{ type: "Expected Goals", value: 2.13 }] },
    ], 10, 11);
    expect(parsed).toEqual({
      home_expected_goals: 2.13,
      away_expected_goals: 0.64,
      status: "available",
    });
  });

  it("does not turn unsupported, missing, duplicate or invalid xG into zero", () => {
    expect(parseEuropeanArchiveFixtureStatistics([], 10, 11)).toMatchObject({
      home_expected_goals: null, away_expected_goals: null, status: "no_data",
    });
    expect(parseEuropeanArchiveFixtureStatistics([
      { team: { id: 10 }, statistics: [{ type: "Expected Goals", value: "N/A" }] },
      { team: { id: 11 }, statistics: [{ type: "Shots on Goal", value: 4 }] },
    ], 10, 11)).toMatchObject({ status: "no_data" });
    expect(parseEuropeanArchiveFixtureStatistics([
      { team: { id: 10 }, statistics: [{ type: "Expected Goals", value: "1.20" }] },
      { team: { id: 11 }, statistics: [] },
    ], 10, 11)).toMatchObject({ home_expected_goals: 1.2, away_expected_goals: null, status: "partial" });
    expect(parseEuropeanArchiveFixtureStatistics([
      { team: { id: 10 }, statistics: [{ type: "Expected Goals", value: 0.8 }] },
      { team: { id: 10 }, statistics: [{ type: "Expected Goals", value: 0.8 }] },
      { team: { id: 11 }, statistics: [{ type: "Expected Goals", value: 1.1 }] },
    ], 10, 11)).toMatchObject({ status: "no_data", home_expected_goals: null });
    expect(parseEuropeanArchiveFixtureStatistics([
      { team: { id: 10 }, statistics: [{ type: "Expected Goals", value: 99 }] },
      { team: { id: 11 }, statistics: [{ type: "Expected Goals", value: 1.1 }] },
    ], 10, 11)).toMatchObject({ status: "partial", home_expected_goals: null, away_expected_goals: 1.1 });
  });
});
