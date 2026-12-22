import { describe, expect, it, vi } from "vitest";
import { confirmPublicResult } from "./d1-results-public-feeds";
import {
  fetchOpenLigaDbResultsForMatches,
  fetchTheSportsDbDayResults,
  openLigaDbSeason,
  parseOpenLigaDbResults,
  parseTheSportsDbDayResults,
  parseTheSportsDbResult,
  selectOpenLigaDbShortcut,
} from "./d1-results-additional-feeds";

const belgianMatch = {
  external_id: "1558707",
  kickoff_at: "2026-12-18T19:45:00.000Z",
  home_team: "Antwerp",
  away_team: "OH Leuven",
  country: "Belgium",
  competition: "Pro League",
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


  it("uses the free daily events endpoint to resolve exact API-Football cross references", () => {
    const event = {
      idEvent: "2496822",
      idAPIfootball: "1558707",
      strSport: "Soccer",
      strTimestamp: "2026-12-18T19:45:00",
      dateEvent: "2026-12-18",
      strHomeTeam: "Antwerp",
      strAwayTeam: "Oud-Heverlee Leuven",
      intHomeScore: "2",
      intAwayScore: "1",
      strStatus: "FT",
    };
    const fixtures = parseTheSportsDbDayResults(
      { events: [event] },
      [belgianMatch],
      "2026-12-18",
    );
    expect(fixtures).toMatchObject([{
      source: "TheSportsDB",
      fixture_id: "1558707",
      status_short: "FT",
      home_score: 2,
      away_score: 1,
    }]);
  });

  it("rejects daily events from a different date, sport, API-Football ID or team order", () => {
    const event = {
      idEvent: "2496822",
      idAPIfootball: "1558707",
      strSport: "Soccer",
      strTimestamp: "2026-12-18T19:45:00",
      dateEvent: "2026-12-18",
      strHomeTeam: "Antwerp",
      strAwayTeam: "Oud-Heverlee Leuven",
      intHomeScore: "2",
      intAwayScore: "1",
      strStatus: "FT",
    };
    const fixtures = parseTheSportsDbDayResults({
      events: [
        event,
        { ...event, idEvent: "duplicate-date", dateEvent: "2026-12-17" },
        { ...event, idEvent: "wrong-sport", strSport: "Basketball" },
        { ...event, idEvent: "wrong-api-id", idAPIfootball: "999" },
        { ...event, idEvent: "reversed", strHomeTeam: "Oud-Heverlee Leuven", strAwayTeam: "Antwerp" },
      ],
    }, [belgianMatch], "2026-12-18");
    expect(fixtures).toHaveLength(1);
    expect(fixtures[0]?.external_match_id).toBe("2496822");
  });

  it("deduplicates the same canonical fixture repeated for multiple Moneyball owners", () => {
    const event = {
      idEvent: "2496822",
      idAPIfootball: "1558707",
      strSport: "Soccer",
      strTimestamp: "2026-12-18T19:45:00",
      dateEvent: "2026-12-18",
      strHomeTeam: "Antwerp",
      strAwayTeam: "Oud-Heverlee Leuven",
      intHomeScore: "2",
      intAwayScore: "1",
      strStatus: "FT",
    };
    const fixtures = parseTheSportsDbDayResults(
      { events: [event] },
      [belgianMatch, { ...belgianMatch, owner_id: "another-owner" }],
      "2026-12-18",
    );
    expect(fixtures).toHaveLength(1);
  });

  it("maps first-half and second-half event statuses to live, never to final", () => {
    const base = {
      idEvent: "2496822",
      idAPIfootball: "1558707",
      strSport: "Soccer",
      strTimestamp: "2026-12-18T19:45:00",
      dateEvent: "2026-12-18",
      strHomeTeam: "Antwerp",
      strAwayTeam: "Oud-Heverlee Leuven",
      intHomeScore: "1",
      intAwayScore: "0",
    };
    expect(parseTheSportsDbDayResults({ events: [{ ...base, strStatus: "1H" }] }, [belgianMatch], "2026-12-18")[0])
      .toMatchObject({ status_short: "LIVE", home_score: 1, away_score: 0 });
    expect(parseTheSportsDbDayResults({ events: [{ ...base, strStatus: "2H" }] }, [belgianMatch], "2026-12-18")[0])
      .toMatchObject({ status_short: "LIVE" });
  });

  it("propagates HTTP 429 so the shared durable circuit breaker can pause the feed", async () => {
    const fetcher: typeof fetch = vi.fn(async () => new Response("rate limit", { status: 429 }));
    await expect(fetchTheSportsDbDayResults("2026-12-18", [belgianMatch], fetcher))
      .rejects.toThrow("TheSportsDB HTTP 429");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("fetches one free date-wide events request and does not search separately per match", async () => {
    const event = {
      idEvent: "2496822",
      idAPIfootball: "1558707",
      strSport: "Soccer",
      strTimestamp: "2026-12-18T19:45:00",
      dateEvent: "2026-12-18",
      strHomeTeam: "Antwerp",
      strAwayTeam: "Oud-Heverlee Leuven",
      intHomeScore: "2",
      intAwayScore: "1",
      strStatus: "FT",
    };
    const urls: string[] = [];
    const fetcher: typeof fetch = vi.fn(async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ events: [event] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const result = await fetchTheSportsDbDayResults("2026-12-18", [belgianMatch], fetcher);
    expect(result).toHaveLength(1);
    expect(urls).toHaveLength(1);
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe("/api/v1/json/123/eventsday.php");
    expect(url.searchParams.get("d")).toBe("2026-12-18");
    expect(url.searchParams.get("s")).toBe("Soccer");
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

  it("rejects OpenLigaDB observations more than three hours from the Moneyball kickoff", () => {
    const payload = [{
      matchID: 83156,
      matchDateTimeUTC: "2026-08-28T22:00:00Z",
      matchIsFinished: true,
      team1: { teamName: "FC Bayern München" },
      team2: { teamName: "VfB Stuttgart" },
      matchResults: [{ resultTypeKind: "After90Minutes", pointsTeam1: 5, pointsTeam2: 1 }],
    }];
    expect(parseOpenLigaDbResults(payload, [germanyMatch])).toEqual([]);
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


  it("maps only live-verified OpenLigaDB 2026/27 competitions outside Germany", () => {
    expect(selectOpenLigaDbShortcut({ country: "England", competition: "Premier League", home_team: "A", away_team: "B" })).toBe("pl");
    expect(selectOpenLigaDbShortcut({ country: "Netherlands", competition: "Eredivisie", home_team: "A", away_team: "B" })).toBe("ere");
    expect(selectOpenLigaDbShortcut({ country: "Germany", competition: "DFB-Pokal", home_team: "A", away_team: "B" })).toBe("dfb");
    expect(selectOpenLigaDbShortcut({ country: "Europe", competition: "UEFA Champions League", home_team: "A", away_team: "B" })).toBe("ucl");
    expect(selectOpenLigaDbShortcut({ country: "Europe", competition: "UEFA Europa League", home_team: "A", away_team: "B" })).toBe("uel2026");
    expect(selectOpenLigaDbShortcut({ country: "Europe", competition: "UEFA Conference League", home_team: "A", away_team: "B" })).toBe("uecl2026");
    expect(selectOpenLigaDbShortcut({ country: "England", competition: "Women's Premier League", home_team: "A", away_team: "B" })).toBeNull();
    expect(selectOpenLigaDbShortcut({ country: "Belgium", competition: "Pro League", home_team: "A", away_team: "B" })).toBeNull();
  });

  it("fetches each unique OpenLigaDB competition-season once and deduplicates owner copies", async () => {
    const first = {
      matchID: 83156,
      matchDateTimeUTC: "2026-08-28T18:30:00Z",
      matchIsFinished: true,
      team1: { teamName: "FC Bayern München" },
      team2: { teamName: "VfB Stuttgart" },
      matchResults: [{ resultTypeKind: "After90Minutes", pointsTeam1: 5, pointsTeam2: 1 }],
    };
    const second = {
      matchID: 83157,
      matchDateTimeUTC: "2026-08-29T18:30:00Z",
      matchIsFinished: true,
      team1: { teamName: "Borussia Dortmund" },
      team2: { teamName: "RB Leipzig" },
      matchResults: [{ resultTypeKind: "After90Minutes", pointsTeam1: 2, pointsTeam2: 0 }],
    };
    const matches = [
      { ...germanyMatch, country: "Germany", competition: "Bundesliga" },
      { ...germanyMatch, owner_id: "owner-2", country: "Germany", competition: "Bundesliga" },
      {
        external_id: "8889",
        kickoff_at: "2026-08-29T18:30:00.000Z",
        home_team: "Borussia Dortmund",
        away_team: "RB Leipzig",
        country: "Germany",
        competition: "Bundesliga",
      },
    ];
    const urls: string[] = [];
    const fetcher: typeof fetch = vi.fn(async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify([first, second]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const result = await fetchOpenLigaDbResultsForMatches(matches, fetcher);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("/getmatchdata/bl1/2026");
    expect(result.leaguesQueried).toEqual(["bl1"]);
    expect(result.fixtures).toHaveLength(2);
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
