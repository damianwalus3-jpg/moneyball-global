import { describe, expect, it } from "vitest";
import { getRecentTeamMatches } from "./match-form-display";

describe("getRecentTeamMatches", () => {
  it("parses the exact recent five results and derives outcome from the score", () => {
    const games = Array.from({ length: 7 }, (_, index) => ({
      date: `2026-12-${String(20 - index).padStart(2, "0")}T18:00:00.000Z`,
      opponent: `Opponent ${index + 1}`,
      venue: index % 2 === 0 ? "HOME" : "AWAY",
      goals_for: index === 0 ? 3 : 1,
      goals_against: index === 0 ? 1 : 1,
      result: "L",
      expected_goals_for: 1.65,
      expected_goals_against: 0.8,
      source_type: index === 0 ? "EUROPEAN_ARCHIVE" : "D1_VERIFIED",
    }));

    const result = getRecentTeamMatches({ last5: games });

    expect(result).toHaveLength(5);
    expect(result[0]).toMatchObject({
      opponent: "Opponent 1",
      venue: "HOME",
      goalsFor: 3,
      goalsAgainst: 1,
      result: "W",
      expectedGoalsFor: 1.65,
      expectedGoalsAgainst: 0.8,
      sourceType: "EUROPEAN_ARCHIVE",
    });
    expect(result[1]?.result).toBe("D");
  });

  it("does not invent scores or display malformed historical rows", () => {
    const result = getRecentTeamMatches({
      last5: [
        { date: "2026-12-20T18:00:00.000Z", opponent: "Valid", goals_for: 0, goals_against: 0 },
        { date: "not-a-date", opponent: "Bad date", goals_for: 2, goals_against: 0 },
        { date: "2026-12-18T18:00:00.000Z", opponent: "Missing score", goals_for: 1 },
        { date: "2026-12-17T18:00:00.000Z", opponent: "Negative score", goals_for: -1, goals_against: 0 },
        null,
      ],
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ opponent: "Valid", goalsFor: 0, goalsAgainst: 0, result: "D" });
  });

  it("marks unavailable xG as null and clamps the requested display count", () => {
    const games = Array.from({ length: 5 }, (_, index) => ({
      date: `2026-12-2${index}T18:00:00.000Z`,
      opponent: `Opponent ${index}`,
      goals_for: 1,
      goals_against: 0,
      expected_goals_for: index === 0 ? 99 : null,
      expected_goals_against: null,
    }));

    const result = getRecentTeamMatches({ last5: games }, 99);

    expect(result).toHaveLength(5);
    expect(result[0]?.expectedGoalsFor).toBeNull();
    expect(result[0]?.expectedGoalsAgainst).toBeNull();
  });
});
