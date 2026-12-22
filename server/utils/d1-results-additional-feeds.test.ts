import { describe, expect, it } from "vitest";
import { confirmPublicResult } from "./d1-results-public-feeds";
import {
  openLigaDbSeason,
  parseOpenLigaDbResults,
  parseTheSportsDbResult,
  selectOpenLigaDbShortcut,
  parseSportScoreResults,
  fetchSportScoreResults,
  getSportScoreUtcDatesForBrusselsDay,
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

  it("maps only supported German leagues and derives season from July-to-June calendar", () => {
    expect(selectOpenLigaDbShortcut({ country: "Germany", competition: "Bundesliga", home_team: "A", away_team: "B" })).toBe("bl1");
    expect(selectOpenLigaDbShortcut({ country: "Germany", competition: "2. Bundesliga", home_team: "A", away_team: "B" })).toBe("bl2");
    expect(selectOpenLigaDbShortcut({ country: "Germany", competition: "3. Liga", home_team: "A", away_team: "B" })).toBe("bl3");
    expect(selectOpenLigaDbShortcut({ country: "Belgium", competition: "Pro League", home_team: "A", away_team: "B" })).toBeNull();
    expect(openLigaDbSeason("2026-12-18")).toBe(2026);
    expect(openLigaDbSeason("2027-04-04")).toBe(2026);
  });
});

describe("SportScore free live/recent result feed", () => {
  const match = {
    external_id: "match-1",
    kickoff_at: "2026-12-22T00:30:00.000Z",
    home_team: "SV Estrella",
    away_team: "Racing Club Aruba",
    country: "Aruba",
    competition: "Aruba Division Di Honor",
    gender: "men",
  };

  const row = {
    home: "SV Estrella",
    away: "Racing Club Aruba",
    home_score: "1",
    away_score: "4",
    status: "finished",
    status_text: "Finished",
    time: "2026-12-22T00:30:00+00:00",
    competition: "Aruba Division Di Honor",
    country: "Aruba",
    url: "/football/match/racing-club-aruba-vs-sv-estrella/6ypq3nhk0w5zmd7/",
  };

  it("parses a current senior men's fixture only when country, competition, home/away and kickoff match exactly", () => {
    expect(parseSportScoreResults({ sport: "football", count: 1, matches: [row] }, [match])).toEqual([{
      source: "SportScore",
      external_match_id: "6ypq3nhk0w5zmd7",
      fixture_id: "6ypq3nhk0w5zmd7",
      status_short: "FT",
      kickoff_at: "2026-12-22T00:30:00.000Z",
      home_team: "SV Estrella",
      away_team: "Racing Club Aruba",
      home_score: 1,
      away_score: 4,
      country: "Aruba",
      competition: "Aruba Division Di Honor",
    }]);
  });

  it("rejects wrong competition, country, reversed teams, wrong kickoff and non-senior competitions", () => {
    expect(parseSportScoreResults({ sport: "football", matches: [{ ...row, country: "Jamaica" }] }, [match])).toEqual([]);
    expect(parseSportScoreResults({ sport: "football", matches: [{ ...row, competition: "Jamaica Premier League" }] }, [match])).toEqual([]);
    expect(parseSportScoreResults({ sport: "football", matches: [{ ...row, home: "Racing Club Aruba", away: "SV Estrella" }] }, [match])).toEqual([]);
    expect(parseSportScoreResults({ sport: "football", matches: [{ ...row, time: "2026-12-23T12:00:00Z" }] }, [match])).toEqual([]);
    expect(parseSportScoreResults({ sport: "football", matches: [{ ...row, competition: "Aruba U18 Women's League" }] }, [match])).toEqual([]);
    expect(parseSportScoreResults({ sport: "football", matches: [row] }, [{ ...match, gender: "women" }])).toEqual([]);
  });

  it("rejects ambiguous duplicate candidates for the same Moneyball fixture", () => {
    expect(parseSportScoreResults({ sport: "football", matches: [row, { ...row, url: "/football/match/duplicate/6ypq3nhk0w5zmd8/" }] }, [match])).toEqual([]);
  });

  it("keeps live and scheduled rows non-final and rejects finished rows without complete scores", () => {
    expect(parseSportScoreResults({ sport: "football", matches: [{ ...row, status: "live", home_score: "1", away_score: "4" }] }, [match])[0])
      .toMatchObject({ status_short: "LIVE", home_score: 1, away_score: 4 });
    expect(parseSportScoreResults({ sport: "football", matches: [{ ...row, home_score: null }] }, [match])).toEqual([]);
  });

  it("queries both UTC dates needed to cover one Brussels calendar day without an API key", async () => {
    const calls: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      calls.push(String(input));
      const date = new URL(String(input)).searchParams.get("date")!;
      return new Response(JSON.stringify({ sport: "football", date, count: 1, matches: date === "2026-12-22" ? [row] : [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    expect(getSportScoreUtcDatesForBrusselsDay("2026-12-22")).toEqual(["2026-12-21", "2026-12-22"]);
    const result = await fetchSportScoreResults(["2026-12-21", "2026-12-22"], [match], fetcher);
    expect(calls).toHaveLength(2);
    expect(calls.every((url) => url.includes("/api/v1/fixtures/") && url.includes("limit=500") && url.includes("src=moneyball-global"))).toBe(true);
    expect(result.itemsReceived).toBe(1);
    expect(result.fixtures).toHaveLength(1);
    expect(result.datesQueried).toEqual(["2026-12-21", "2026-12-22"]);
    expect(result.errors).toEqual([]);
  });

  it("normalizes the provider's country-prefixed competition labels", () => {
    const countryPrefixed = { ...row, competition: "Aruba Division Di Honor" };
    const fixture = parseSportScoreResults({ sport: "football", matches: [countryPrefixed] }, [{
      ...match,
      competition: "Division Di Honor",
    }]);
    expect(fixture).toHaveLength(1);
  });

  it("reports provider HTTP 429 as a source error without returning unverified results", async () => {
    const failed = await fetchSportScoreResults(["2026-12-21"], [match], async () => new Response("limited", { status: 429 }));
    expect(failed.fixtures).toEqual([]);
    expect(failed.errors[0]).toContain("SportScore 2026-12-21 HTTP 429");
  });
});

