import { describe, expect, it } from "vitest";
import {
  getFootballDataOrgUtcWindow,
  parseFootballDataOrgMatches,
} from "./d1-results-football-data-org";
import type { D1DueMatch } from "./d1-automatic-results-sync";

const match: D1DueMatch = {
  id: "canonical-1",
  owner_id: "owner-1",
  external_id: "1558707",
  source: "API-Football",
  home_team: "Liverpool",
  away_team: "Real Madrid",
  kickoff_at: "2026-12-24T20:00:00.000Z",
  status: "finished",
  country: "Europe",
  competition: "UEFA Champions League",
  gender: "men",
};

describe("football-data.org independent result feed", () => {
  it("uses a UTC date window covering Brussels CET/CEST edge fixtures", () => {
    expect(getFootballDataOrgUtcWindow("2026-12-24")).toEqual({
      dateFrom: "2026-12-23",
      dateTo: "2026-12-25",
    });
    expect(getFootballDataOrgUtcWindow("invalid")).toBeNull();
    expect(getFootballDataOrgUtcWindow("2026-02-30")).toBeNull();
  });

  it("parses exact final scores only for a unique canonical fixture", () => {
    const rows = parseFootballDataOrgMatches({
      matches: [{
        id: 501,
        utcDate: "2026-12-24T20:00:00Z",
        status: "FINISHED",
        homeTeam: { name: "Liverpool FC" },
        awayTeam: { name: "Real Madrid CF" },
        score: { fullTime: { homeTeam: 2, awayTeam: 1 } },
      }],
    }, [match]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: "FootballDataOrg",
      status_short: "FT",
      home_score: 2,
      away_score: 1,
    });
  });

  it("does not invent scores or accept scheduled/live observations", () => {
    const fixtures = [
      { id: 501, utcDate: "2026-12-24T20:00:00Z", status: "FINISHED",
        homeTeam: { name: "Liverpool" }, awayTeam: { name: "Real Madrid" },
        score: { fullTime: { homeTeam: null, awayTeam: null } } },
      { id: 502, utcDate: "2026-12-24T20:00:00Z", status: "IN_PLAY",
        homeTeam: { name: "Liverpool" }, awayTeam: { name: "Real Madrid" },
        score: { fullTime: { homeTeam: 1, awayTeam: 0 } } },
      { id: 503, utcDate: "2026-12-24T20:00:00Z", status: "SCHEDULED",
        homeTeam: { name: "Liverpool" }, awayTeam: { name: "Real Madrid" },
        score: { fullTime: { homeTeam: null, awayTeam: null } } },
    ];
    expect(parseFootballDataOrgMatches({ matches: fixtures }, [match])).toEqual([]);
  });

  it("requires exact unique team/kickoff mapping and rejects ambiguous rows", () => {
    const fixture = {
      id: 501,
      utcDate: "2026-12-24T20:00:00Z",
      status: "FINISHED",
      homeTeam: { name: "Liverpool" },
      awayTeam: { name: "Real Madrid" },
      score: { fullTime: { homeTeam: 2, awayTeam: 1 } },
    };
    expect(parseFootballDataOrgMatches({ matches: [fixture] }, [
      match, { ...match, id: "canonical-2" },
    ])).toEqual([]);
    expect(parseFootballDataOrgMatches({ matches: [fixture] }, [
      match, { ...match, id: "other-owner-match", owner_id: "owner-2" },
    ])).toHaveLength(1);
  });

  it("maps postponed and cancelled games to void only after exact unique matching", () => {
    const postponed = parseFootballDataOrgMatches({ matches: [{
      id: 601, utcDate: match.kickoff_at, status: "POSTPONED",
      homeTeam: { name: "Liverpool" }, awayTeam: { name: "Real Madrid" },
    }] }, [match]);
    expect(postponed[0]).toMatchObject({ status_short: "PST", home_score: null, away_score: null });

    const cancelled = parseFootballDataOrgMatches({ matches: [{
      id: 602, utcDate: match.kickoff_at, status: "CANCELLED",
      homeTeam: { name: "Liverpool" }, awayTeam: { name: "Real Madrid" },
    }] }, [match]);
    expect(cancelled[0]).toMatchObject({ status_short: "CANC", home_score: null, away_score: null });
  });
});
