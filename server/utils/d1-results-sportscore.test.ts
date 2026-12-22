import { describe, expect, it, vi } from "vitest";
import {
  fetchSportScoreResults,
  parseSportScoreResults,
  parseSportScoreWidgetResults,
} from "./d1-results-sportscore";
import { confirmPublicResult } from "./d1-results-public-feeds";

const match = {
  external_id: "1558707",
  kickoff_at: "2026-12-21T19:00:00.000Z",
  home_team: "Club Brugge",
  away_team: "KAA Gent",
  country: "Belgium",
  competition: "Pro League",
};

function event(overrides: Record<string, unknown> = {}) {
  return {
    id: "sportscore-123",
    home: "Club Brugge",
    away: "KAA Gent",
    home_score: "2",
    away_score: "1",
    status: "finished",
    status_text: "Finished",
    time: "2026-12-21T19:00:00+00:00",
    competition: "Belgian Pro League",
    country: "Belgium",
    url: "/football/match/club-brugge-vs-kaa-gent/sportscore-123/",
    ...overrides,
  };
}

function envelope(matches: unknown[], date = "2026-12-21") {
  return { sport: "football", date, count: matches.length, matches };
}

function widgetEnvelope(matches: unknown[]) {
  return { sport: "football", count: matches.length, matches, updated: "2026-12-22T19:00:00Z" };
}

describe("SportScore free daily fixtures adapter", () => {
  it("accepts an exact senior men's fixture by country, competition, ordered teams and kickoff", () => {
    const fixtures = parseSportScoreResults(envelope([event()]), [match], "2026-12-21");
    expect(fixtures).toEqual([{
      source: "SportScore",
      fixture_id: "sportscore-123",
      external_match_id: "sportscore-123",
      status_short: "FT",
      kickoff_at: "2026-12-21T19:00:00.000Z",
      home_team: "Club Brugge",
      away_team: "KAA Gent",
      home_score: 2,
      away_score: 1,
    }]);
  });

  it("can corroborate but never supplies a result without another provider", () => {
    const sportScore = parseSportScoreResults(envelope([event()]), [match], "2026-12-21");
    const footy = [{
      source: "FootyNomad" as const,
      fixture_id: "footy-1",
      external_match_id: "footy-1",
      status_short: "FT",
      kickoff_at: match.kickoff_at,
      home_team: match.home_team,
      away_team: match.away_team,
      home_score: 2,
      away_score: 1,
    }];
    expect(confirmPublicResult(match, footy, sportScore))
      .toEqual({ home: 2, away: 1, status: "finished" });
    expect(confirmPublicResult(match, [], sportScore)).toBeNull();
  });

  it("rejects a wrong date, sport, country, competition, reversed teams or kickoff", () => {
    expect(parseSportScoreResults(envelope([event()], "2026-12-20"), [match], "2026-12-21")).toEqual([]);
    expect(parseSportScoreResults({ ...envelope([event()]), sport: "basketball" }, [match], "2026-12-21")).toEqual([]);
    expect(parseSportScoreResults(envelope([event({ country: "Netherlands" })]), [match], "2026-12-21")).toEqual([]);
    expect(parseSportScoreResults(envelope([event({ competition: "Eredivisie" })]), [match], "2026-12-21")).toEqual([]);
    expect(parseSportScoreResults(envelope([event({ home: "KAA Gent", away: "Club Brugge" })]), [match], "2026-12-21")).toEqual([]);
    expect(parseSportScoreResults(envelope([event({ time: "2026-12-21T23:30:00Z" })]), [match], "2026-12-21")).toEqual([]);
  });

  it("rejects all women, youth, reserve and university competitions", () => {
    for (const override of [
      { competition: "Belgian Pro League Women" },
      { competition: "U21 League" },
      { home: "Club Brugge U23" },
      { away: "KAA Gent Women" },
      { competition: "University Championship" },
    ]) {
      expect(parseSportScoreResults(envelope([event(override)]), [match], "2026-12-21")).toEqual([]);
    }
  });

  it("preserves duplicate provider rows so the settlement selector rejects ambiguity", () => {
    const duplicates = parseSportScoreResults(
      envelope([event(), event({ id: "sportscore-124" })]),
      [match],
      "2026-12-21",
    );
    expect(duplicates).toHaveLength(2);
    const footy = [{
      source: "FootyNomad" as const,
      fixture_id: "footy-1",
      external_match_id: "footy-1",
      status_short: "FT",
      kickoff_at: match.kickoff_at,
      home_team: match.home_team,
      away_team: match.away_team,
      home_score: 2,
      away_score: 1,
    }];
    expect(confirmPublicResult(match, footy, duplicates)).toBeNull();
  });

  it("accepts equivalent competition aliases but rejects two distinct kickoff identities", () => {
    const secondCompetition = { ...match, competition: "Belgian Pro League" };
    expect(parseSportScoreResults(envelope([event()]), [match, secondCompetition], "2026-12-21")).toHaveLength(1);
    const ambiguous = [
      match,
      { ...match, kickoff_at: "2026-12-21T20:00:00.000Z" },
    ];
    expect(parseSportScoreResults(envelope([event()]), ambiguous, "2026-12-21")).toEqual([]);
  });

  it("deduplicates identical fixture identities across owners", () => {
    const fixtures = parseSportScoreResults(
      envelope([event()]),
      [{ ...match, owner_id: "owner-a" }, { ...match, owner_id: "owner-b" }],
      "2026-12-21",
    );
    expect(fixtures).toHaveLength(1);
  });

  it("maps live and void statuses without converting them into final scores", () => {
    expect(parseSportScoreResults(envelope([event({ status: "live" })]), [match], "2026-12-21")[0])
      .toMatchObject({ status_short: "LIVE" });
    expect(parseSportScoreResults(envelope([event({ status: "postponed", home_score: null, away_score: null })]), [match], "2026-12-21")[0])
      .toMatchObject({ status_short: "PST", home_score: null, away_score: null });
    expect(parseSportScoreResults(envelope([event({ status: "cancelled", home_score: null, away_score: null })]), [match], "2026-12-21")[0])
      .toMatchObject({ status_short: "CANC" });
  });

  it("fails closed when the provider reports more than the documented 200-row daily cap", () => {
    expect(parseSportScoreResults({ ...envelope([event()]), count: 201 }, [match], "2026-12-21")).toEqual([]);
    expect(parseSportScoreResults({ ...envelope([event()]), matches: Array.from({ length: 201 }, () => event()) }, [match], "2026-12-21")).toEqual([]);
  });
});

describe("SportScore free live/recent widget adapter", () => {
  it("uses the same strict exact matching rules for the widget feed", () => {
    expect(parseSportScoreWidgetResults(widgetEnvelope([event()]), [match])).toMatchObject([{
      source: "SportScore",
      fixture_id: "sportscore-123",
      status_short: "FT",
      home_score: 2,
      away_score: 1,
    }]);
  });

  it("rejects malformed, truncated and non-football widget envelopes", () => {
    expect(parseSportScoreWidgetResults({ ...widgetEnvelope([event()]), sport: "basketball" }, [match])).toEqual([]);
    expect(parseSportScoreWidgetResults({ ...widgetEnvelope([event()]), count: 51 }, [match])).toEqual([]);
    expect(parseSportScoreWidgetResults({ ...widgetEnvelope([event()]), matches: Array.from({ length: 51 }, () => event()) }, [match])).toEqual([]);
  });

  it("does not use widget events outside the exact due match country, competition, teams and kickoff", () => {
    expect(parseSportScoreWidgetResults(widgetEnvelope([
      event({ country: "Netherlands" }),
      event({ competition: "Eredivisie" }),
      event({ away: "Ajax" }),
    ]), [match])).toEqual([]);
  });
});

describe("SportScore daily fetch", () => {
  it("uses one UTC date request per due day with the documented 200-row limit and app attribution source", async () => {
    const urls: string[] = [];
    const fetcher: typeof fetch = vi.fn(async (input) => {
      urls.push(String(input));
      const url = new URL(String(input));
      const payload = url.pathname === "/api/widget/matches/"
        ? widgetEnvelope([event()])
        : envelope([event()]);
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const result = await fetchSportScoreResults([match], fetcher);
    expect(result.datesQueried).toEqual(["2026-12-21"]);
    expect(result.errors).toEqual([]);
    expect(result.fixtures).toHaveLength(1);
    expect(result.widgetQueried).toBe(true);
    expect(result.widgetFixturesReceived).toBe(1);
    expect(urls).toHaveLength(2);
    const url = new URL(urls[0]!);
    const widgetUrl = new URL(urls[1]!);
    expect(widgetUrl.pathname).toBe("/api/widget/matches/");
    expect(widgetUrl.searchParams.get("sport")).toBe("football");
    expect(widgetUrl.searchParams.get("limit")).toBe("50");
    expect(widgetUrl.searchParams.get("src")).toBe("moneyball-global");
    expect(url.origin).toBe("https://sportscore.com");
    expect(url.pathname).toBe("/api/v1/fixtures/");
    expect(url.searchParams.get("sport")).toBe("football");
    expect(url.searchParams.get("date")).toBe("2026-12-21");
    expect(url.searchParams.get("limit")).toBe("200");
    expect(url.searchParams.get("src")).toBe("moneyball-global");
  });

  it("queries two UTC dates when a Brussels-day backlog crosses midnight UTC", async () => {
    const urls: string[] = [];
    const fetcher: typeof fetch = vi.fn(async (input) => {
      urls.push(String(input));
      const url = new URL(String(input));
      const payload = url.pathname === "/api/widget/matches/"
        ? widgetEnvelope([])
        : envelope([], url.searchParams.get("date")!);
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const result = await fetchSportScoreResults([
      match,
      { ...match, external_id: "late", kickoff_at: "2026-12-22T02:30:00+01:00" },
    ], fetcher);
    expect(result.datesQueried).toEqual(["2026-12-21", "2026-12-22"]);
    expect(urls).toHaveLength(3);
  });

  it("rejects a response with an incomplete count rather than using a partial page", async () => {
    const fetcher: typeof fetch = vi.fn(async (input) => new Response(
      JSON.stringify(new URL(String(input)).pathname === "/api/widget/matches/"
        ? widgetEnvelope([])
        : { ...envelope([event()]), count: 152 }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));
    const result = await fetchSportScoreResults([match], fetcher);
    expect(result.fixtures).toEqual([]);
    expect(result.errors).toEqual(["SportScore 2026-12-21: incomplete_or_mismatched_daily_response"]);
  });

  it("records provider errors without failing the whole results sync", async () => {
    const fetcher: typeof fetch = vi.fn(async () => new Response("rate limited", { status: 429 }));
    const result = await fetchSportScoreResults([match], fetcher);
    expect(result.fixtures).toEqual([]);
    expect(result.errors).toEqual([
      "SportScore 2026-12-21: HTTP 429",
      "SportScore live widget: HTTP 429",
    ]);
  });
});
