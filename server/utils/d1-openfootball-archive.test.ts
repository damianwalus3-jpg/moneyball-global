import { describe, expect, it } from "vitest";
import {
  parseOpenFootballMatches,
  rotateOpenFootballQueue,
  type OpenFootballLeagueFile,
} from "./d1-openfootball-archive";

const file: OpenFootballLeagueFile = {
  path: "2025-26/be.1.json",
  country: "Belgium",
  league: "Belgian Pro League",
  season: 2025,
  current: false,
};

const makeFile = (path: string): OpenFootballLeagueFile => ({
  ...file,
  path,
});

describe("OpenFootball public archive importer", () => {
  it("parses completed senior fixtures and preserves full-time and half-time scores", () => {
    const rows = parseOpenFootballMatches({
      name: "Belgium First Division A 2025/26",
      matches: [
        { round: "Matchday 1", date: "2025-07-25", time: "19:45", team1: "Royal Antwerp FC", team2: "Union Saint-Gilloise", score: { ht: [1, 0], ft: [1, 1] } },
        { round: "Matchday 1", date: "2025-07-26", team1: "Club Brugge", team2: "KV Mechelen", score: { ft: [2, 0] } },
      ],
    }, file);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      season: 2025,
      status_short: "FT",
      home_team: "Royal Antwerp FC",
      away_team: "Union Saint-Gilloise",
      home_score: 1,
      away_score: 1,
      fulltime_home: 1,
      fulltime_away: 1,
      halftime_home: 1,
      halftime_away: 0,
      source: "OpenFootball",
      kickoff_at: "2025-07-25T23:59:59.999Z",
    });
    expect(rows[0]?.fixture_id).toBeLessThan(0);
    expect(rows[0]?.league_id).toBeLessThan(0);
  });

  it("does not turn scheduled matches or incomplete scores into finished results", () => {
    const rows = parseOpenFootballMatches({
      matches: [
        { date: "2025-07-25", team1: "A", team2: "B" },
        { date: "2025-07-26", team1: "C", team2: "D", score: { ft: [1, null] } },
      ],
    }, file);
    expect(rows).toEqual([]);
  });

  it("rejects malformed calendar dates, impossible scores and youth/women teams", () => {
    const rows = parseOpenFootballMatches({
      matches: [
        { date: "2025-02-31", team1: "Invalid Date FC", team2: "Valid FC", score: { ft: [1, 0] } },
        { date: "2025-07-26", team1: "Club U19", team2: "Senior FC", score: { ft: [1, 0] } },
        { date: "2025-07-27", team1: "Women FC", team2: "Senior FC", score: { ft: [1, 0] } },
        { date: "2025-07-28", team1: "Senior A", team2: "Senior B", score: { ft: [31, 0] } },
      ],
    }, file);
    expect(rows).toEqual([]);
  });

  it("keeps stable source IDs for the same fixture and separates other files", () => {
    const raw = {
      matches: [{
        date: "2025-07-25",
        team1: "Royal Antwerp FC",
        team2: "Union Saint-Gilloise",
        score: { ft: [1, 1] },
      }],
    };
    const first = parseOpenFootballMatches(raw, file)[0];
    const repeated = parseOpenFootballMatches(raw, file)[0];
    const otherLeague = parseOpenFootballMatches(raw, makeFile("2025-26/be.2.json"))[0];
    expect(first?.fixture_id).toBe(repeated?.fixture_id);
    expect(first?.fixture_id).not.toBe(otherLeague?.fixture_id);
    expect(first?.league_id).not.toBe(otherLeague?.league_id);
  });

  it("rotates the persistent file queue without starving later seasons", () => {
    const files = [
      makeFile("2024-25/be.1.json"),
      makeFile("2024-25/de.1.json"),
      makeFile("2025-26/be.1.json"),
      makeFile("2025-26/de.1.json"),
    ];
    expect(rotateOpenFootballQueue(files, null).map((x) => x.path)).toEqual(files.map((x) => x.path));
    expect(rotateOpenFootballQueue(files, "2024-25/de.1.json").map((x) => x.path)).toEqual([
      "2025-26/be.1.json",
      "2025-26/de.1.json",
      "2024-25/be.1.json",
      "2024-25/de.1.json",
    ]);
    expect(rotateOpenFootballQueue([], null)).toEqual([]);
  });
});
