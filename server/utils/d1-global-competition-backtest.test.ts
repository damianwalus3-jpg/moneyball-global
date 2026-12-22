import { describe, expect, it } from "vitest";
import {
  evaluateGlobalCompetitionBacktest,
  type GlobalCompetitionBacktestTarget,
} from "./d1-global-competition-backtest";
import type { HistoricalMatchRow } from "./d1-prediction-engine";

function dataset() {
  const targets: GlobalCompetitionBacktestTarget[] = [];
  const history: HistoricalMatchRow[] = [];
  for (let index = 0; index < 8; index += 1) {
    const home = "Home Team " + index;
    const away = "Away Team " + index;
    const kickoff = new Date(Date.UTC(2026, 0, 10 + index, 18)).toISOString();
    targets.push({
      fixture_id: 9000 + index,
      country: "United States",
      competition: "Major League Soccer",
      kickoff_at: kickoff,
      home_team: home,
      away_team: away,
      home_score: index % 3 === 0 ? 1 : 2,
      away_score: index % 2 === 0 ? 0 : 1,
    });
    for (let game = 0; game < 4; game += 1) {
      const prior = new Date(Date.UTC(2025, 10, 1 + game, 18)).toISOString();
      history.push({
        id: "home-" + index + "-" + game,
        home_team: home,
        away_team: "Home Opponent " + game,
        competition: "Major League Soccer",
        country: "United States",
        kickoff_at: prior,
        home_score: 2,
        away_score: game % 2,
        source_type: "OWNER_VERIFIED",
      });
      history.push({
        id: "away-" + index + "-" + game,
        home_team: "Away Opponent " + game,
        away_team: away,
        competition: "Major League Soccer",
        country: "United States",
        kickoff_at: prior,
        home_score: game % 2,
        away_score: 1,
        source_type: "OWNER_VERIFIED",
      });
    }
    history.push({
      id: "wrong-cup-" + index,
      home_team: home,
      away_team: "Cup Opponent",
      competition: "US Open Cup",
      country: "United States",
      kickoff_at: "2025-12-01T18:00:00.000Z",
      home_score: 9,
      away_score: 0,
      source_type: "OWNER_VERIFIED",
    });
    history.push({
      id: "wrong-country-" + index,
      home_team: away,
      away_team: "Toronto FC",
      competition: "Major League Soccer",
      country: "Canada",
      kickoff_at: "2025-12-02T18:00:00.000Z",
      home_score: 0,
      away_score: 9,
      source_type: "OWNER_VERIFIED",
    });
    history.push({
      id: "target-leak-" + index,
      home_team: home,
      away_team: away,
      competition: "Major League Soccer",
      country: "United States",
      kickoff_at: kickoff,
      home_score: 99,
      away_score: 0,
      source_type: "OWNER_VERIFIED",
    });
  }
  return { targets, history };
}

describe("GLOBAL chronological competition-isolated Poisson backtest", () => {
  it("uses a chronological holdout and excludes other competitions, countries and target-result leakage", () => {
    const { targets, history } = dataset();
    const result = evaluateGlobalCompetitionBacktest(targets, history, {
      holdout_fraction: 0.25,
      minimum_holdout_predictions: 2,
    });

    expect(result.status).toBe("completed");
    expect(result.model_id).toBe("GLOBAL_POISSON_CHRONOLOGICAL_V1");
    expect(result.target_fixtures).toBe(8);
    expect(result.eligible_predictions).toBe(8);
    expect(result.skipped_for_history).toBe(0);
    expect(result.chronological_split.train_predictions).toBe(6);
    expect(result.chronological_split.holdout_predictions).toBe(2);
    expect(result.train.predictions).toBe(6);
    expect(result.holdout.predictions).toBe(2);
    expect(result.overall.brier_score).not.toBeNull();
    expect(result.overall.log_loss).not.toBeNull();
    expect(result.per_competition).toHaveLength(1);
    expect(result.per_competition[0]).toMatchObject({
      country: "United States",
      competition: "Major League Soccer",
      target_fixtures: 8,
      predictions: 8,
    });
    expect(result.methodology).toContain("exact competition");
    expect(result.limitations.some(item => item.includes("bookmaker odds"))).toBe(true);
  });

  it("fails closed when the chronological holdout has too few eligible forecasts", () => {
    const { targets, history } = dataset();
    const result = evaluateGlobalCompetitionBacktest(targets, history, {
      holdout_fraction: 0.25,
      minimum_holdout_predictions: 3,
    });
    expect(result.status).toBe("insufficient_data");
    expect(result.chronological_split.holdout_predictions).toBe(2);
  });

  it("returns a safe insufficient-data result for an empty target set", () => {
    const result = evaluateGlobalCompetitionBacktest([], [], { minimum_holdout_predictions: 1 });
    expect(result.status).toBe("insufficient_data");
    expect(result.target_fixtures).toBe(0);
    expect(result.eligible_predictions).toBe(0);
    expect(result.train.predictions).toBe(0);
    expect(result.holdout.predictions).toBe(0);
  });
});
