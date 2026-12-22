import { describe, expect, it } from "vitest";
import { checkPublicResultConfirmation, classifyPublicFixtureStatus, confirmPublicResult, parseEspnResults, parseFootyNomadResultsForMatches } from "./d1-results-public-feeds";
import { rotateEspnLeagues } from "../../supabase/functions/moneyball-results-sync/espn-leagues";

const match = {
  external_id: "123",
  kickoff_at: "2026-12-17T19:00:00.000Z",
  home_team: "Club Brugge",
  away_team: "KAA Gent",
};

const footyHtml = '<h1>Football matches on 17 December 2026</h1><a class="ticket ticket-ft" href="/fixture/998"><span class="ticket-home">Club Brugge</span><span class="ticket-hs">2</span>–<span class="ticket-as">1</span><span class="ticket-away">KAA Gent</span><time datetime="2026-12-17T19:00:00Z">19:00</time></a>';

const espnPayload = {
  events: [{
    id: "9988",
    date: "2026-12-17T19:00:00Z",
    status: { type: { name: "STATUS_FINAL", completed: true } },
    competitions: [{ competitors: [
      { homeAway: "home", team: { displayName: "Club Brugge" }, score: "2" },
      { homeAway: "away", team: { displayName: "KAA Gent" }, score: "1" },
    ] }],
  }],
};

describe("public result provider statuses", () => {
  it.each(["FT", "AET", "PEN", "AWD", "WO"])("classifies %s as finished", (status) => {
    expect(classifyPublicFixtureStatus(status)).toBe("finished");
  });
  it.each(["PST", "CANC", "ABD"])("classifies %s as void", (status) => {
    expect(classifyPublicFixtureStatus(status)).toBe("void");
  });
  it.each(["1H", "HT", "2H", "LIVE", "SUSP"])("does not settle %s", (status) => {
    expect(classifyPublicFixtureStatus(status)).toBe("live");
  });
  it("does not settle unknown or scheduled statuses", () => {
    expect(classifyPublicFixtureStatus("NS")).toBe("pending");
    expect(classifyPublicFixtureStatus("unknown")).toBe("pending");
  });
});

describe("independent public score feeds", () => {
  it("parses the actual FootyNomad daily result text", () => {
    const results = parseFootyNomadResultsForMatches(footyHtml, "2026-12-17", [match]);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ source: "FootyNomad", status_short: "FT", home_score: 2, away_score: 1 });
  });

  it("does not treat identical fixtures owned by different users as ambiguous", () => {
    const multiTenantMatches = [
      { ...match, owner_id: "owner-a" },
      { ...match, owner_id: "owner-b" },
    ];
    const results = parseFootyNomadResultsForMatches(footyHtml, "2026-12-17", multiTenantMatches);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ home_team: "Club Brugge", away_team: "KAA Gent" });
  });

  it("rejects duplicate and non-final FootyNomad rows", () => {
    const duplicate = [
      '<a class="ticket ticket-ft" href="/fixture/998"><span class="ticket-home">Club Brugge</span><span class="ticket-hs">2</span><span class="ticket-as">1</span><span class="ticket-away">KAA Gent</span><time datetime="2026-12-17T19:00:00Z">19:00</time></a>',
      '<a class="ticket ticket-ft" href="/fixture/999"><span class="ticket-home">Club Brugge</span><span class="ticket-hs">1</span><span class="ticket-as">0</span><span class="ticket-away">KAA Gent</span><time datetime="2026-12-17T19:00:00Z">19:00</time></a>',
    ].join("");
    expect(parseFootyNomadResultsForMatches(duplicate, "2026-12-17", [match])).toHaveLength(0);
    const postponed = '<a class="ticket ticket-pst" href="/fixture/1000"><span class="ticket-home">Club Brugge</span><span class="ticket-away">KAA Gent</span><time datetime="2026-12-17T19:00:00Z">19:00</time></a>';
    expect(parseFootyNomadResultsForMatches(postponed, "2026-12-17", [match])[0])
      .toMatchObject({ status_short: "PST", home_score: null, away_score: null });
    const live = '<a class="ticket ticket-live" href="/fixture/1001"><span class="ticket-home">Club Brugge</span><span class="ticket-hs">1</span><span class="ticket-as">0</span><span class="ticket-away">KAA Gent</span><time datetime="2026-12-17T19:00:00Z">19:00</time></a>';
    expect(parseFootyNomadResultsForMatches(live, "2026-12-17", [match])[0]?.status_short).toBe("LIVE");

    const postponedFeed = parseFootyNomadResultsForMatches(postponed, "2026-12-17", [match]);
    const postponedEspn = parseEspnResults({
      events: [{ ...espnPayload.events[0], status: { type: { name: "STATUS_POSTPONED", completed: false } } }],
    }, "bel.1");
    expect(confirmPublicResult(match, postponedFeed, postponedEspn))
      .toEqual({ home: 0, away: 0, status: "void", void_status: "PST" });

    const cancelledEspn = parseEspnResults({
      events: [{ ...espnPayload.events[0], status: { type: { name: "STATUS_CANCELED", completed: false } } }],
    }, "bel.1");
    expect(confirmPublicResult(match, postponedFeed, cancelledEspn)).toBeNull();
  });

  it("excludes women's, youth, reserve and academy fixtures from the senior men's results feed", () => {
    const base = {
      id: "9988",
      date: "2026-12-17T19:00:00Z",
      status: { type: { name: "STATUS_FULL_TIME", completed: true } },
      competitions: [{ competitors: [
        { homeAway: "home", team: { displayName: "Club Brugge" }, score: "2" },
        { homeAway: "away", team: { displayName: "KAA Gent" }, score: "1" },
      ] }],
    };
    for (const override of [
      { name: "Club Brugge Women at KAA Gent Women" },
      { name: "Club Brugge U21 at KAA Gent" },
      { season: { slug: "2026-27-under-21-league" } },
      { name: "Club Brugge at KAA Gent", competitions: [{ ...base.competitions[0], notes: [{ headline: "U19 Youth League" }] }] },
    ]) {
      expect(parseEspnResults({ events: [{ ...base, ...override }] }, "all")).toEqual([]);
    }
  });

  it("parses ESPN final results", () => {
    const results = parseEspnResults(espnPayload, "bel.1");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ status_short: "FT", home_score: 2, away_score: 1 });
  });

  it("confirms only when both sources identify the same fixture and score", () => {
    const footy = parseFootyNomadResultsForMatches(footyHtml, "2026-12-17", [match]);
    const espn = parseEspnResults(espnPayload, "bel.1");
    expect(confirmPublicResult(match, footy, espn)).toEqual({ home: 2, away: 1, status: "finished" });
    const conflict = parseEspnResults({ events: [{
      ...espnPayload.events[0],
      competitions: [{ competitors: [
        { homeAway: "home", team: { displayName: "Club Brugge" }, score: "3" },
        { homeAway: "away", team: { displayName: "KAA Gent" }, score: "1" },
      ] }],
    }] }, "bel.1");
    expect(confirmPublicResult(match, footy, conflict)).toBeNull();
  });

  it("reports why FootyNomad and ESPN did not confirm a result", () => {
    const footy = parseFootyNomadResultsForMatches(footyHtml, "2026-12-17", [match]);
    const espn = parseEspnResults(espnPayload, "bel.1");

    expect(checkPublicResultConfirmation(match, [], espn).failure).toBe("FOOTYNOMAD_MATCH_MISSING");
    expect(checkPublicResultConfirmation(match, footy, []).failure).toBe("ESPN_MATCH_MISSING");
    expect(checkPublicResultConfirmation(match, [...footy, ...footy], espn).failure).toBe("FOOTYNOMAD_MATCH_NOT_UNIQUE");
    expect(checkPublicResultConfirmation(match, footy, [...espn, ...espn]).failure).toBe("ESPN_MATCH_NOT_UNIQUE");

    const inProgressEspn = parseEspnResults({
      events: [{ ...espnPayload.events[0], status: { type: { name: "STATUS_IN_PROGRESS", completed: false } } }],
    }, "bel.1");
    expect(checkPublicResultConfirmation(match, footy, inProgressEspn).failure).toBe("STATUS_MISMATCH");

    const missingFootyScore = footy.map((row) => ({ ...row, home_score: null }));
    expect(checkPublicResultConfirmation(match, missingFootyScore, espn).failure).toBe("FOOTYNOMAD_SCORE_MISSING");

    const conflictingEspn = parseEspnResults({ events: [{
      ...espnPayload.events[0],
      competitions: [{ competitors: [
        { homeAway: "home", team: { displayName: "Club Brugge" }, score: "3" },
        { homeAway: "away", team: { displayName: "KAA Gent" }, score: "1" },
      ] }],
    }] }, "bel.1");
    expect(checkPublicResultConfirmation(match, footy, conflictingEspn).failure).toBe("SCORE_MISMATCH");
  });

  it("rejects ambiguous fixtures and mismatched kickoff/team identity", () => {
    const footy = parseFootyNomadResultsForMatches(footyHtml, "2026-12-17", [match]);
    const espn = parseEspnResults(espnPayload, "bel.1");
    expect(confirmPublicResult(match, [...footy, ...footy], espn)).toBeNull();
    expect(confirmPublicResult({ ...match, away_team: "Anderlecht" }, footy, espn)).toBeNull();
    expect(confirmPublicResult({ ...match, kickoff_at: "2026-12-18T05:30:00Z" }, footy, espn)).toBeNull();
  });
});

describe("ESPN league rotation", () => {
  it("reaches every selected competition over successive cron slots", () => {
    const leagues = Array.from({ length: 19 }, (_, index) => "league." + index);
    const first = rotateEspnLeagues(leagues, 0, 8);
    const second = rotateEspnLeagues(leagues, 1, 8);
    const third = rotateEspnLeagues(leagues, 2, 8);
    expect(first).toHaveLength(8);
    expect(second).toHaveLength(8);
    expect(third).toHaveLength(8);
    expect(new Set([...first, ...second, ...third]).size).toBe(19);
  });
  it("returns no duplicates and handles small or invalid batches", () => {
    expect(rotateEspnLeagues(["a", "a", "b"], 0, 8)).toEqual(["a", "b"]);
    expect(rotateEspnLeagues(["a", "b"], 0, 0)).toEqual([]);
  });
});