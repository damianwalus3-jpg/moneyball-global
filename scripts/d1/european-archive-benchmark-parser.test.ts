import { describe, expect, it } from "vitest";
import {
  parseEuropeanArchiveBenchmarkRows,
  safeExpectedGoals,
} from "./european-archive-benchmark-parser";

describe("production archive benchmark xG parser", () => {
  it("preserves complete paired xG values, including valid zero", () => {
    const rows = parseEuropeanArchiveBenchmarkRows([{
      fixture_id: 501,
      league_id: 39,
      home_team: "Arsenal",
      away_team: "Chelsea",
      country: "England",
      competition: "Premier League",
      kickoff_at: "2026-12-01T18:00:00.000Z",
      fulltime_home: 2,
      fulltime_away: 0,
      home_expected_goals: "1.85",
      away_expected_goals: 0,
    }]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      home_expected_goals: 1.85,
      away_expected_goals: 0,
      source_type: "EUROPEAN_ARCHIVE",
    });
  });

  it("keeps missing, partial, malformed and out-of-range xG null rather than zero", () => {
    const rows = parseEuropeanArchiveBenchmarkRows([
      {
        fixture_id: 502, league_id: 39, home_team: "Arsenal", away_team: "Chelsea",
        country: "England", competition: "Premier League", kickoff_at: "2026-12-01T18:00:00.000Z",
        fulltime_home: 1, fulltime_away: 1, home_expected_goals: 1.2, away_expected_goals: null,
      },
      {
        fixture_id: 503, league_id: 39, home_team: "Liverpool", away_team: "Everton",
        country: "England", competition: "Premier League", kickoff_at: "2026-12-02T18:00:00.000Z",
        fulltime_home: 3, fulltime_away: 1, home_expected_goals: "not-xg", away_expected_goals: 1.1,
      },
      {
        fixture_id: 504, league_id: 39, home_team: "Leeds", away_team: "Burnley",
        country: "England", competition: "Premier League", kickoff_at: "2026-12-03T18:00:00.000Z",
        fulltime_home: 0, fulltime_away: 0, home_expected_goals: 16, away_expected_goals: -0.1,
      },
    ]);

    expect(rows).toHaveLength(3);
    expect(rows.map((row) => [row.home_expected_goals, row.away_expected_goals])).toEqual([
      [1.2, null],
      [null, 1.1],
      [null, null],
    ]);
  });

  it("rejects xG values outside the provider archive schema", () => {
    expect(safeExpectedGoals(0)).toBe(0);
    expect(safeExpectedGoals(15)).toBe(15);
    expect(safeExpectedGoals(-0.01)).toBeNull();
    expect(safeExpectedGoals(15.01)).toBeNull();
    expect(safeExpectedGoals(Number.NaN)).toBeNull();
    expect(safeExpectedGoals("")).toBeNull();
    expect(safeExpectedGoals(null)).toBeNull();
  });

  it("does not turn incomplete match rows into historical observations", () => {
    const rows = parseEuropeanArchiveBenchmarkRows([{
      fixture_id: 505, league_id: 39, home_team: "Arsenal", away_team: "Chelsea",
      country: "England", competition: "Premier League", kickoff_at: "2026-12-01T18:00:00.000Z",
      fulltime_home: null, fulltime_away: 0, home_expected_goals: 1.4, away_expected_goals: 0.5,
    }]);
    expect(rows).toHaveLength(0);
  });
});
