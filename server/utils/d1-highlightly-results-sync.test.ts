import { describe, expect, it } from "vitest";
import { parseHighlightlyMatches } from "./d1-highlightly-results-sync";

const match = {
  external_id: "123",
  kickoff_at: "2026-12-17T19:00:00.000Z",
  home_team: "Club Brugge",
  away_team: "KAA Gent",
};

describe("Highlightly result parser", () => {
  it("parses a finished match and exact score", () => {
    const result = parseHighlightlyMatches({
      data: [{
        id: 98765,
        date: "2026-12-17T19:00:00.000Z",
        homeTeam: { name: "Club Brugge" },
        awayTeam: { name: "KAA Gent" },
        state: { description: "Finished", score: { current: "2 - 1" } },
      }],
    }, "2026-12-17", [match]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      source: "Highlightly", fixture_id: "98765", status_short: "FT",
      home_score: 2, away_score: 1,
    });
  });

  it("parses statuses without treating live scores as final", () => {
    const result = parseHighlightlyMatches({
      data: [{
        id: 98766, date: "2026-12-17T19:00:00.000Z",
        homeTeam: { name: "Club Brugge" }, awayTeam: { name: "KAA Gent" },
        state: { description: "Second half", score: { current: "1 - 0" } },
      }],
    }, "2026-12-17", [match]);
    expect(result[0]).toMatchObject({ status_short: "2H", home_score: 1, away_score: 0 });
  });

  it("rejects ambiguous, mismatched and malformed fixtures", () => {
    const event = {
      id: 1, date: "2026-12-17T19:00:00.000Z",
      homeTeam: { name: "Club Brugge" }, awayTeam: { name: "KAA Gent" },
      state: { description: "Finished", score: { current: "2 - 1" } },
    };
    expect(parseHighlightlyMatches({ data: [event, event] }, "2026-12-17", [match])).toHaveLength(0);
    expect(parseHighlightlyMatches({ data: [{ ...event, awayTeam: { name: "Anderlecht" } }] }, "2026-12-17", [match])).toHaveLength(0);
    expect(parseHighlightlyMatches({ data: [{ ...event, state: { description: "Finished", score: { current: "2-1x" } } }] }, "2026-12-17", [match])[0]?.home_score).toBeNull();
    expect(parseHighlightlyMatches({ data: [event] }, "2026-12-18", [match])).toHaveLength(0);
  });

  it("does not accept an invalid envelope", () => {
    expect(parseHighlightlyMatches({ matches: [] }, "2026-12-17", [match])).toEqual([]);
  });
});
