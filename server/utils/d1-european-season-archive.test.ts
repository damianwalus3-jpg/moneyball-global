import { describe, expect, it } from "vitest";
import {
  parseEuropeanArchiveLeagueSeasons,
  parseEuropeanArchiveFixtures,
  parseEuropeanArchiveStandings,
  EUROPEAN_ARCHIVE_CRON,
  EUROPEAN_ARCHIVE_API_REQUESTS_PER_RUN,
} from "./d1-european-season-archive";

describe("European league season archive parsing", () => {
  it("spreads the unchanged 96-request daily API budget across four runs per hour", () => {
    expect(EUROPEAN_ARCHIVE_CRON).toBe("5,20,35,50 * * * *");
    expect(EUROPEAN_ARCHIVE_API_REQUESTS_PER_RUN).toBe(1);
    expect(EUROPEAN_ARCHIVE_API_REQUESTS_PER_RUN * 4 * 24).toBe(96);
  });
  it("keeps European domestic senior leagues and preserves every advertised season", () => {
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

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      league_id: 78,
      season: 2024,
      league_name: "Bundesliga",
      country: "Germany",
      fixtures_coverage: true,
      standings_coverage: true,
    });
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
});
