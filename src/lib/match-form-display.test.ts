import { describe, expect, it } from "vitest";
import { getRecentTeamMatches, getTeamFormMetrics } from "./match-form-display";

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


describe("getTeamFormMetrics", () => {
  it("returns all verified form, venue and xG aggregates from the saved snapshot", () => {
    const metrics = getTeamFormMetrics({
      matches: 10, wins: 6, draws: 2, losses: 2,
      home_matches: 6, away_matches: 4,
      archive_matches: 7, owner_verified_matches: 3, xg_matches: 5,
      avg_goals_for: 1.8, avg_goals_against: 0.9,
      avg_home_goals_for: 2.1, avg_home_goals_against: 0.7,
      avg_away_goals_for: 1.35, avg_away_goals_against: 1.2,
      avg_xg_for: 1.62, avg_xg_against: 0.88,
    });
    expect(metrics).toEqual({
      matches: 10, wins: 6, draws: 2, losses: 2,
      homeMatches: 6, awayMatches: 4,
      archiveMatches: 7, ownerVerifiedMatches: 3, xgMatches: 5,
      avgGoalsFor: 1.8, avgGoalsAgainst: 0.9,
      avgHomeGoalsFor: 2.1, avgHomeGoalsAgainst: 0.7,
      avgAwayGoalsFor: 1.35, avgAwayGoalsAgainst: 1.2,
      avgXgFor: 1.62, avgXgAgainst: 0.88,
    });
  });

  it("keeps unavailable or malformed aggregates explicit instead of inventing zeros", () => {
    const metrics = getTeamFormMetrics({
      matches: "10", wins: -1, draws: 2.5, losses: 1,
      avg_goals_for: null, avg_goals_against: 99,
      avg_xg_for: "1.5", avg_xg_against: 0.8,
    });
    expect(metrics.matches).toBe(0);
    expect(metrics.wins).toBe(0);
    expect(metrics.draws).toBe(0);
    expect(metrics.losses).toBe(1);
    expect(metrics.avgGoalsFor).toBeNull();
    expect(metrics.avgGoalsAgainst).toBeNull();
    expect(metrics.avgXgFor).toBeNull();
    expect(metrics.avgXgAgainst).toBe(0.8);
  });
});
