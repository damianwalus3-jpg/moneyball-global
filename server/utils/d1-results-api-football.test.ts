import { describe, expect, it } from "vitest";
import { getExactD1ApiFootballFixture, parseD1ApiFootballFixtures } from "./d1-results-api-football";

const date = "2026-12-17";

function fixture(id: number, status: string, kickoff = "2026-12-17T19:00:00+01:00") {
  return {
    fixture: { id, date: kickoff, status: { short: status } },
    teams: { home: { name: "Versailles" }, away: { name: "Nantes" } },
    goals: { home: 2, away: 1 },
  };
}

describe("API-Football result fixtures", () => {
  it("maps finished fixtures with real integer scores and Brussels dates", () => {
    const rows = parseD1ApiFootballFixtures({ response: [fixture(123, "FT")] }, date);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: "API-Football",
      fixture_id: "123",
      status_short: "FT",
      home_team: "Versailles",
      away_team: "Nantes",
      home_score: 2,
      away_score: 1,
    });
  });

  it("does not turn live, postponed or scoreless fixtures into final scores", () => {
    const rows = parseD1ApiFootballFixtures({
      response: [
        fixture(1, "LIVE"),
        fixture(2, "PST"),
        { ...fixture(3, "FT"), goals: { home: null, away: 1 } },
      ],
    }, date);
    expect(rows.map((row) => row.status_short)).toEqual(["LIVE", "PST"]);
    expect(rows.every((row) => row.home_score === null && row.away_score === null)).toBe(true);
  });

  it("filters wrong dates, malformed IDs and duplicate fixture IDs", () => {
    const rows = parseD1ApiFootballFixtures({
      response: [
        fixture(123, "FT"),
        fixture(123, "FT"),
        fixture(124, "FT", "2026-12-18T00:30:00+01:00"),
        fixture(0, "FT"),
      ],
    }, date);
    expect(rows.map((row) => row.fixture_id)).toEqual(["123"]);
  });

  it("requires the immutable API-Football ID, exact teams and near kickoff", () => {
    const rows = parseD1ApiFootballFixtures({ response: [fixture(123, "FT")] }, date);
    const match = {
      external_id: "123",
      home_team: "Versailles",
      away_team: "Nantes",
      kickoff_at: "2026-12-17T18:00:00.000Z",
    };
    expect(getExactD1ApiFootballFixture(match, rows)).toHaveLength(1);
    expect(getExactD1ApiFootballFixture({ ...match, external_id: "124" }, rows)).toHaveLength(0);
    expect(getExactD1ApiFootballFixture({ ...match, away_team: "Lorient" }, rows)).toHaveLength(0);
    expect(getExactD1ApiFootballFixture({ ...match, kickoff_at: "2026-12-18T05:30:00.000Z" }, rows)).toHaveLength(0);
  });
});
