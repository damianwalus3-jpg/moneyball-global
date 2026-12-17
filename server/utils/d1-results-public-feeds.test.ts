import { describe, expect, it } from "vitest";
import { confirmPublicResult, parseEspnResults, parseFootyNomadResults, parseFootyNomadResultsForMatches } from "./d1-results-public-feeds";

const match = {
  external_id: "123",
  kickoff_at: "2026-12-17T19:00:00.000Z",
  home_team: "Club Brugge",
  away_team: "KAA Gent",
};

const footyHtml = `
<a href="/fixture/998" class="ticket-ft">
  <span class="ticket-home">Club Brugge</span>
  <span class="ticket-hs">2</span>
  <span class="ticket-away">KAA Gent</span>
  <span class="ticket-as">1</span>
  <time datetime="2026-12-17T19:00:00Z">19:00</time>
</a>`;

const espnPayload = {
  events: [{
    id: "9988",
    date: "2026-12-17T19:00:00Z",
    status: { type: { name: "STATUS_FINAL", completed: true } },
    competitions: [{
      competitors: [
        { homeAway: "home", team: { displayName: "Club Brugge" }, score: "2" },
        { homeAway: "away", team: { displayName: "KAA Gent" }, score: "1" },
      ],
    }],
  }],
};

describe("independent public score feeds", () => {
  it("parses finished FootyNomad results with scores", () => {
    const results = parseFootyNomadResults(footyHtml);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ status_short: "FT", home_score: 2, away_score: 1 });
  });

  it("parses FootyNomad daily result text without relying on fixture links or hidden CSS classes", () => {
    const html = "<h1>Football matches on 17 December 2026</h1><p>full time Club Brugge 2–1 KAA Gent Jan Breydel Stadium</p>";
    const results = parseFootyNomadResultsForMatches(html, "2026-12-17", [match]);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      source: "FootyNomad", status_short: "FT", home_team: "Club Brugge", away_team: "KAA Gent",
      home_score: 2, away_score: 1, kickoff_at: match.kickoff_at,
    });
  });

  it("does not accept duplicate or unconfirmed FootyNomad text matches", () => {
    const duplicate = "<p>full time Club Brugge 2–1 KAA Gent</p><p>full time Club Brugge 1–0 KAA Gent</p>";
    expect(parseFootyNomadResultsForMatches(duplicate, "2026-12-17", [match])).toHaveLength(0);
    const postponed = parseFootyNomadResultsForMatches("<p>postponed Club Brugge vs KAA Gent</p>", "2026-12-17", [match]);
    expect(postponed[0]).toMatchObject({ status_short: "PST", home_score: null, away_score: null });
  });

  it("parses ESPN final results", () => {
    const results = parseEspnResults(espnPayload, "bel.1");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ status_short: "FT", home_score: 2, away_score: 1 });
  });

  it("confirms only when both independent sources match the same unique fixture and score", () => {
    const footy = parseFootyNomadResults(footyHtml);
    const espn = parseEspnResults(espnPayload, "bel.1");
    expect(confirmPublicResult(match, footy, espn)).toEqual({ home: 2, away: 1, status: "finished" });
    expect(confirmPublicResult(match, footy, parseEspnResults({
      events: [{
        ...espnPayload.events[0],
        competitions: [{ competitors: [
          { homeAway: "home", team: { displayName: "Club Brugge" }, score: "3" },
          { homeAway: "away", team: { displayName: "KAA Gent" }, score: "1" },
        ] }],
      }],
    }, "bel.1"))).toBeNull();
  });

  it("rejects ambiguous matches and mismatched kickoff/team identity", () => {
    const footy = parseFootyNomadResults(footyHtml);
    const espn = parseEspnResults(espnPayload, "bel.1");
    expect(confirmPublicResult(match, [...footy, ...footy], espn)).toBeNull();
    expect(confirmPublicResult({ ...match, away_team: "Anderlecht" }, footy, espn)).toBeNull();
    expect(confirmPublicResult({ ...match, kickoff_at: "2026-12-18T05:30:00Z" }, footy, espn)).toBeNull();
  });

  it("does not settle a match when one source has no score or is not final", () => {
    const footy = parseFootyNomadResults(footyHtml);
    const espn = parseEspnResults({ events: [{
      ...espnPayload.events[0],
      status: { type: { name: "STATUS_IN_PROGRESS", completed: false } },
    }] }, "bel.1");
    expect(confirmPublicResult(match, footy, espn)).toBeNull();
  });
});
