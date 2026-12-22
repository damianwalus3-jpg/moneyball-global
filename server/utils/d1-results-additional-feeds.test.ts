import { describe, expect, it } from "vitest";
import { confirmPublicResult } from "./d1-results-public-feeds";
import {
  openLigaDbSeason,
  parseOpenLigaDbResults,
  parseTheSportsDbResult,
  selectOpenLigaDbShortcut,
} from "./d1-results-additional-feeds";

const belgianMatch = {
  external_id: "1558707",
  kickoff_at: "2026-12-18T19:45:00.000Z",
  home_team: "Antwerp",
  away_team: "OH Leuven",
};

describe("TheSportsDB free v1 result adapter", () => {
  it("accepts only the exact API-Football fixture ID, teams, Brussels date and kickoff", () => {
    const payload = {
      event: [{
        idEvent: "2496822",
        idAPIfootball: "1558707",
        strSport: "Soccer",
        strTimestamp: "2026-12-18T19:45:00",
        strHomeTeam: "Antwerp",
        strAwayTeam: "Oud-Heverlee Leuven",
        intHomeScore: "2",
        intAwayScore: "1",
        strStatus: "FT",
      }],
    };
    expect(parseTheSportsDbResult(payload, belgianMatch)).toEqual([{
      source: "TheSportsDB",
      external_match_id: "2496822",
      fixture_id: "1558707",
      status_short: "FT",
      kickoff_at: "2026-12-18T19:45:00.000Z",
      home_team: "Antwerp",
      away_team: "Oud-Heverlee Leuven",
      home_score: 2,
      away_score: 1,
    }]);
  });

  it("rejects a different API-Football ID, reversed teams and an out-of-window kickoff", () => {
    const base = {
      idEvent: "2496822",
      idAPIfootball: "1558707",
      strSport: "Soccer",
      strTimestamp: "2026-12-18T19:45:00",
      strHomeTeam: "Antwerp",
      strAwayTeam: "Oud-Heverlee Leuven",
      intHomeScore: "2",
      intAwayScore: "1",
      strStatus: "FT",
    };
    expect(parseTheSportsDbResult({ event: [{ ...base, idAPIfootball: "999" }] }, belgianMatch)).toEqual([]);
    expect(parseTheSportsDbResult({ event: [{ ...base, strHomeTeam: "Oud-Heverlee Leuven", strAwayTeam: "Antwerp" }] }, belgianMatch)).toEqual([]);
    expect(parseTheSportsDbResult({ event: [{ ...base, strTimestamp: "2026-12-19T10:00:00" }] }, belgianMatch)).toEqual([]);
  });

  it("confirms the API-Football ID cross-linked full team name against Moneyball's OH Leuven alias", () => {
    const sportsDb = parseTheSportsDbResult({ event: [{
      idEvent: "2496822",
      idAPIfootball: "1558707",
      strSport: "Soccer",
      strTimestamp: "2026-12-18T19:45:00",
      strHomeTeam: "Antwerp",
      strAwayTeam: "Oud-Heverlee Leuven",
      intHomeScore: "2",
      intAwayScore: "1",
      strStatus: "FT",
    }] }, belgianMatch);
    const footy = [{
      source: "FootyNomad" as const,
      external_match_id: "footy-1",
      fixture_id: "footy-1",
      status_short: "FT",
      kickoff_at: belgianMatch.kickoff_at,
      home_team: "Antwerp",
      away_team: "OH Leuven",
      home_score: 2,
      away_score: 1,
    }];
    expect(sportsDb).toHaveLength(1);
    expect(confirmPublicResult(belgianMatch, footy, sportsDb))
      .toEqual({ home: 2, away: 1, status: "finished" });
  });

  it("keeps scheduled or live events non-final even if the API includes score fields", () => {
    const event = {
      idEvent: "2496822",
      idAPIfootball: "1558707",
      strSport: "Soccer",
      strTimestamp: "2026-12-18T19:45:00",
      strHomeTeam: "Antwerp",
      strAwayTeam: "Oud-Heverlee Leuven",
      intHomeScore: null,
      intAwayScore: null,
      strStatus: "NS",
    };
    expect(parseTheSportsDbResult({ event: [event] }, belgianMatch)[0])
      .toMatchObject({ status_short: "NS", home_score: null, away_score: null });
  });
});

describe("OpenLigaDB free result adapter", () => {
  const germanyMatch = {
    external_id: "8888",
    kickoff_at: "2026-08-28T18:30:00.000Z",
    home_team: "Bayern München",
    away_team: "VfB Stuttgart",
  };

  it("parses the final After90Minutes score for an exact German fixture", () => {
    const payload = [{
      matchID: 83156,
      matchDateTimeUTC: "2026-08-28T18:30:00Z",
      matchIsFinished: true,
      team1: { teamName: "FC Bayern München" },
      team2: { teamName: "VfB Stuttgart" },
      matchResults: [
        { resultTypeKind: "HalfTime", pointsTeam1: 1, pointsTeam2: 0 },
        { resultTypeKind: "After90Minutes", pointsTeam1: 5, pointsTeam2: 1 },
      ],
    }];
    expect(parseOpenLigaDbResults(payload, [germanyMatch])).toMatchObject([{
      source: "OpenLigaDB",
      external_match_id: "83156",
      fixture_id: "83156",
      status_short: "FT",
      home_score: 5,
      away_score: 1,
    }]);
  });

  it("does not mark a match final without an After90Minutes result", () => {
    const payload = [{
      matchID: 83156,
      matchDateTimeUTC: "2026-08-28T18:30:00Z",
      matchIsFinished: true,
      team1: { teamName: "FC Bayern München" },
      team2: { teamName: "VfB Stuttgart" },
      matchResults: [{ resultTypeKind: "HalfTime", pointsTeam1: 1, pointsTeam2: 0 }],
    }];
    expect(parseOpenLigaDbResults(payload, [germanyMatch])[0])
      .toMatchObject({ status_short: "NS", home_score: null, away_score: null });
  });

  it("maps verified OpenLigaDB 2026/27 senior competitions and UEFA cups", () => {
    const kickoff = "2026-12-21T18:00:00.000Z";
    const map = (country: string, competition: string) =>
      selectOpenLigaDbShortcut({ country, competition, home_team: "A", away_team: "B", kickoff_at: kickoff });
    expect(map("England", "Premier League")).toBe("pl");
    expect(map("Netherlands", "Eredivisie")).toBe("ere");
    expect(map("Europe", "UEFA Champions League")).toBe("ucl");
    expect(map("Europe", "UEFA Europa League")).toBe("uel2026");
    expect(map("Europe", "UEFA Conference League")).toBe("uecl2026");
    expect(map("Germany", "DFB Pokal")).toBe("dfb");
    expect(map("England", "Women's Premier League")).toBeNull();
    expect(map("Netherlands", "Eredivisie Women")).toBeNull();
  });

  it("maps only supported German leagues and derives season from July-to-June calendar", () => {
    expect(selectOpenLigaDbShortcut({ country: "Germany", competition: "Bundesliga", home_team: "A", away_team: "B", kickoff_at: "2026-12-18T18:00:00.000Z" })).toBe("bl1");
    expect(selectOpenLigaDbShortcut({ country: "Germany", competition: "2. Bundesliga", home_team: "A", away_team: "B", kickoff_at: "2026-12-18T18:00:00.000Z" })).toBe("bl2");
    expect(selectOpenLigaDbShortcut({ country: "Germany", competition: "3. Liga", home_team: "A", away_team: "B", kickoff_at: "2026-12-18T18:00:00.000Z" })).toBe("bl3");
    expect(selectOpenLigaDbShortcut({ country: "Belgium", competition: "Pro League", home_team: "A", away_team: "B", kickoff_at: "2026-12-18T18:00:00.000Z" })).toBeNull();
    expect(openLigaDbSeason("2026-12-18")).toBe(2026);
    expect(openLigaDbSeason("2027-04-04")).toBe(2026);
  });
});
