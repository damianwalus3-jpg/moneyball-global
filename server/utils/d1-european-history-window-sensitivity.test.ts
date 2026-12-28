import { describe, expect, it } from "vitest";
import {
  evaluateEuropeanArchiveHistoryWindowSensitivity,
  type EuropeanArchiveBacktestTarget,
} from "./d1-poisson-archive-backtest";
import type { HistoricalMatchRow } from "./d1-prediction-engine";

const makeTarget = (fixtureId: number, homeTeam: string, awayTeam: string): EuropeanArchiveBacktestTarget => ({
  fixture_id: fixtureId,
  league_id: -39,
  competition: "Premier League",
  country: "England",
  kickoff_at: "2026-12-10T20:00:00.000Z",
  home_team: homeTeam,
  away_team: awayTeam,
  home_score: 2,
  away_score: 0,
});

function teamHistory(
  fixtureId: number,
  team: string,
  year: number,
  count: number,
  startMonth = 0,
): HistoricalMatchRow[] {
  return Array.from({ length: count }, (_unused, index) => {
    const kickoff = new Date(Date.UTC(year, startMonth, 2 + index * 3, 18)).toISOString();
    const isHome = index % 2 === 0;
    return {
      id: "EUROPEAN_ARCHIVE:" + fixtureId + ":" + team + ":" + year + ":" + index,
      league_id: -39,
      country: "England",
      home_team: isHome ? team : "Opponent " + fixtureId + " " + year + " " + index,
      away_team: isHome ? "Opponent " + fixtureId + " " + year + " " + index : team,
      kickoff_at: kickoff,
      home_score: index % 3 === 0 ? 2 : 1,
      away_score: index % 3 === 0 ? 0 : 1,
      source_type: "EUROPEAN_ARCHIVE",
    };
  });
}

describe("EUROPA history window sensitivity", () => {
  it("uses the same ten-match live gate for 2025 and 2024+ windows, and identifies new fixtures made analyzable by 2024 history", () => {
    const targetWith2025Depth = makeTarget(-9002, "Arsenal", "Chelsea");
    const targetNeeds2024History = makeTarget(-9001, "Liverpool", "Everton");
    const historyByTarget = new Map<number, HistoricalMatchRow[]>([
      [targetWith2025Depth.fixture_id, [
        ...teamHistory(targetWith2025Depth.fixture_id, targetWith2025Depth.home_team, 2025, 20),
        ...teamHistory(targetWith2025Depth.fixture_id, targetWith2025Depth.away_team, 2025, 20),
        ...teamHistory(targetWith2025Depth.fixture_id, targetWith2025Depth.home_team, 2024, 10),
        ...teamHistory(targetWith2025Depth.fixture_id, targetWith2025Depth.away_team, 2024, 10),
      ]],
      [targetNeeds2024History.fixture_id, [
        ...teamHistory(targetNeeds2024History.fixture_id, targetNeeds2024History.home_team, 2025, 8),
        ...teamHistory(targetNeeds2024History.fixture_id, targetNeeds2024History.away_team, 2025, 8),
        ...teamHistory(targetNeeds2024History.fixture_id, targetNeeds2024History.home_team, 2024, 12),
        ...teamHistory(targetNeeds2024History.fixture_id, targetNeeds2024History.away_team, 2024, 12),
      ]],
    ]);

    const report = evaluateEuropeanArchiveHistoryWindowSensitivity(
      [targetWith2025Depth, targetNeeds2024History],
      historyByTarget,
    );

    expect(report.baseline_start_at).toBe("2025-01-01T00:00:00.000Z");
    expect(report.extended_start_at).toBe("2024-01-01T00:00:00.000Z");
    expect(report.development.baseline_2025_predictions).toBe(1);
    expect(report.development.extended_2024_predictions).toBe(1);
    expect(report.development.paired_fixtures).toBe(1);
    expect(report.development.mean_history_matches_per_team_2025).toBe(10);
    expect(report.development.mean_history_matches_per_team_2024).toBe(15);
    expect(report.holdout.baseline_2025_predictions).toBe(0);
    expect(report.holdout.extended_2024_predictions).toBe(1);
    expect(report.holdout.additional_predictions).toBe(1);
    expect(report.production_promotion_allowed).toBe(false);
  });

  it("keeps all archive results strictly before each target kickoff", () => {
    const target = makeTarget(-9010, "Arsenal", "Chelsea");
    const history = [
      ...teamHistory(target.fixture_id, target.home_team, 2024, 12),
      ...teamHistory(target.fixture_id, target.away_team, 2024, 12),
      ...teamHistory(target.fixture_id, target.home_team, 2025, 8),
      ...teamHistory(target.fixture_id, target.away_team, 2025, 8),
      {
        id: "EUROPEAN_ARCHIVE:future",
        league_id: -39,
        country: "England",
        home_team: "Arsenal",
        away_team: "Chelsea",
        kickoff_at: "2026-12-11T20:00:00.000Z",
        home_score: 9,
        away_score: 0,
        source_type: "EUROPEAN_ARCHIVE" as const,
      },
    ];
    const report = evaluateEuropeanArchiveHistoryWindowSensitivity(
      [target],
      new Map([[target.fixture_id, history]]),
    );
    expect(report.development.extended_2024_predictions).toBe(0);
    expect(report.holdout.extended_2024_predictions).toBe(1);
    expect(report.holdout.mean_history_matches_per_team_2024).toBe(10);
  });
});
