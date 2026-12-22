import {
  calculatePoissonPicks,
  modelCoverage,
  summarizeTeamForm,
  type HistoricalMatchRow,
  type PoissonModelOptions,
} from "./d1-prediction-engine";

export interface GlobalCompetitionBacktestTarget {
  fixture_id: number;
  country: string;
  competition: string;
  kickoff_at: string;
  home_team: string;
  away_team: string;
  home_score: number;
  away_score: number;
}

export interface GlobalCompetitionBacktestMetrics {
  predictions: number;
  coverage_percent: number;
  accuracy_percent: number | null;
  brier_score: number | null;
  log_loss: number | null;
  calibration_error: number | null;
}

export interface GlobalCompetitionBacktestOptions {
  max_matches_per_team?: number;
  minimum_history_matches_per_team?: number;
  minimum_model_coverage_percent?: number;
  holdout_fraction?: number;
  minimum_holdout_predictions?: number;
  model_options?: PoissonModelOptions;
}

interface ScoredTarget {
  fixture_id: number;
  country: string;
  competition: string;
  kickoff_at: string;
  home_history_matches: number;
  away_history_matches: number;
  actual: "1" | "X" | "2";
  predicted: "1" | "X" | "2";
  probabilities: Record<"1" | "X" | "2", number>;
}

export interface GlobalCompetitionBacktestResult {
  status: "completed" | "insufficient_data";
  model_id: "GLOBAL_POISSON_CHRONOLOGICAL_V1";
  generated_at: string;
  target_fixtures: number;
  eligible_predictions: number;
  skipped_for_history: number;
  train: GlobalCompetitionBacktestMetrics;
  holdout: GlobalCompetitionBacktestMetrics;
  overall: GlobalCompetitionBacktestMetrics;
  chronological_split: {
    train_predictions: number;
    holdout_predictions: number;
    holdout_fraction: number;
    minimum_holdout_predictions: number;
  };
  per_competition: Array<{
    country: string;
    competition: string;
    target_fixtures: number;
    predictions: number;
    metrics: GlobalCompetitionBacktestMetrics;
  }>;
  methodology: string;
  limitations: string[];
}

const DEFAULT_MAX_MATCHES_PER_TEAM = 80;
const DEFAULT_MINIMUM_HISTORY_MATCHES_PER_TEAM = 4;
const DEFAULT_MINIMUM_MODEL_COVERAGE_PERCENT = 55;
const DEFAULT_HOLDOUT_FRACTION = 0.25;
const DEFAULT_MINIMUM_HOLDOUT_PREDICTIONS = 30;

function normalizeLabel(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function validTarget(target: GlobalCompetitionBacktestTarget): boolean {
  return Number.isSafeInteger(target.fixture_id) && target.fixture_id > 0 &&
    Boolean(normalizeLabel(target.country)) && Boolean(normalizeLabel(target.competition)) &&
    Boolean(String(target.home_team ?? "").trim()) && Boolean(String(target.away_team ?? "").trim()) &&
    normalizeLabel(target.home_team) !== normalizeLabel(target.away_team) &&
    Number.isFinite(Date.parse(target.kickoff_at)) &&
    Number.isSafeInteger(target.home_score) && target.home_score >= 0 &&
    Number.isSafeInteger(target.away_score) && target.away_score >= 0;
}

function actualOutcome(home: number, away: number): "1" | "X" | "2" {
  return home > away ? "1" : home === away ? "X" : "2";
}

function metricsFor(rows: ScoredTarget[], totalTargets: number): GlobalCompetitionBacktestMetrics {
  if (!rows.length) {
    return {
      predictions: 0,
      coverage_percent: 0,
      accuracy_percent: null,
      brier_score: null,
      log_loss: null,
      calibration_error: null,
    };
  }

  let correct = 0;
  let brierTotal = 0;
  let logLossTotal = 0;
  const bins = Array.from({ length: 10 }, () => ({ count: 0, confidence: 0, correct: 0 }));

  for (const row of rows) {
    const hit = row.predicted === row.actual;
    if (hit) correct += 1;
    for (const outcome of ["1", "X", "2"] as const) {
      const expected = row.actual === outcome ? 1 : 0;
      brierTotal += (row.probabilities[outcome] - expected) ** 2;
    }
    logLossTotal += -Math.log(Math.max(0.000001, Math.min(1, row.probabilities[row.actual])));
    const confidence = row.probabilities[row.predicted];
    const bin = bins[Math.min(9, Math.floor(confidence * 10))];
    if (bin) {
      bin.count += 1;
      bin.confidence += confidence;
      bin.correct += hit ? 1 : 0;
    }
  }

  const calibrationError = bins.reduce((total, bin) => {
    if (!bin.count) return total;
    return total + (bin.count / rows.length) *
      Math.abs((bin.confidence / bin.count) - (bin.correct / bin.count));
  }, 0);

  return {
    predictions: rows.length,
    coverage_percent: totalTargets ? Math.round((rows.length / totalTargets) * 1000) / 10 : 0,
    accuracy_percent: Math.round((correct / rows.length) * 1000) / 10,
    brier_score: Math.round((brierTotal / rows.length) * 10000) / 10000,
    log_loss: Math.round((logLossTotal / rows.length) * 10000) / 10000,
    calibration_error: Math.round(calibrationError * 10000) / 10000,
  };
}

/**
 * Chronological, competition-isolated GLOBAL Poisson evaluation.
 * Each target can use only verified history from the same country and exact
 * competition, and summarizeTeamForm enforces the strict pre-kickoff delay.
 */
export function evaluateGlobalCompetitionBacktest(
  rawTargets: GlobalCompetitionBacktestTarget[],
  history: HistoricalMatchRow[],
  options: GlobalCompetitionBacktestOptions = {},
): GlobalCompetitionBacktestResult {
  const maxMatches = Number.isSafeInteger(options.max_matches_per_team)
    ? Math.max(1, Math.min(80, options.max_matches_per_team as number))
    : DEFAULT_MAX_MATCHES_PER_TEAM;
  const minimumHistory = Number.isSafeInteger(options.minimum_history_matches_per_team)
    ? Math.max(1, Math.min(80, options.minimum_history_matches_per_team as number))
    : DEFAULT_MINIMUM_HISTORY_MATCHES_PER_TEAM;
  const minimumCoverage = Number.isFinite(options.minimum_model_coverage_percent)
    ? Math.max(0, Math.min(100, options.minimum_model_coverage_percent as number))
    : DEFAULT_MINIMUM_MODEL_COVERAGE_PERCENT;
  const holdoutFraction = Number.isFinite(options.holdout_fraction)
    ? Math.max(0.1, Math.min(0.5, options.holdout_fraction as number))
    : DEFAULT_HOLDOUT_FRACTION;
  const minimumHoldout = Number.isSafeInteger(options.minimum_holdout_predictions)
    ? Math.max(1, Math.min(10000, options.minimum_holdout_predictions as number))
    : DEFAULT_MINIMUM_HOLDOUT_PREDICTIONS;

  const unique = new Map<number, GlobalCompetitionBacktestTarget>();
  for (const target of rawTargets) {
    if (validTarget(target) && !unique.has(target.fixture_id)) unique.set(target.fixture_id, target);
  }
  const targets = [...unique.values()].sort((a, b) =>
    Date.parse(a.kickoff_at) - Date.parse(b.kickoff_at) || a.fixture_id - b.fixture_id);

  const scored: ScoredTarget[] = [];
  const targetCounts = new Map<string, { country: string; competition: string; targets: number; predictions: ScoredTarget[] }>();

  for (const target of targets) {
    const key = normalizeLabel(target.country) + "|" + normalizeLabel(target.competition);
    const group = targetCounts.get(key) ?? {
      country: target.country,
      competition: target.competition,
      targets: 0,
      predictions: [],
    };
    group.targets += 1;
    const home = summarizeTeamForm(
      history, target.home_team, target.kickoff_at, undefined, target.country, maxMatches, target.competition,
    );
    const away = summarizeTeamForm(
      history, target.away_team, target.kickoff_at, undefined, target.country, maxMatches, target.competition,
    );
    const coverage = modelCoverage(home, away);
    if (home.matches >= minimumHistory && away.matches >= minimumHistory && coverage >= minimumCoverage) {
      const picks = calculatePoissonPicks(home, away, options.model_options);
      const probabilities: Record<"1" | "X" | "2", number> = { "1": 0, X: 0, "2": 0 };
      for (const pick of picks) {
        if (pick.market === "1X2" && (pick.selection === "1" || pick.selection === "X" || pick.selection === "2")) {
          probabilities[pick.selection] = pick.probability / 100;
        }
      }
      const total = probabilities["1"] + probabilities.X + probabilities["2"];
      if (Number.isFinite(total) && total > 0) {
        probabilities["1"] /= total;
        probabilities.X /= total;
        probabilities["2"] /= total;
        const predicted = (["1", "X", "2"] as const)
          .sort((left, right) => probabilities[right] - probabilities[left])[0];
        if (predicted) {
          const row: ScoredTarget = {
            fixture_id: target.fixture_id,
            country: target.country,
            competition: target.competition,
            kickoff_at: target.kickoff_at,
            home_history_matches: home.matches,
            away_history_matches: away.matches,
            actual: actualOutcome(target.home_score, target.away_score),
            predicted,
            probabilities,
          };
          scored.push(row);
          group.predictions.push(row);
        }
      }
    }
    targetCounts.set(key, group);
  }

  const splitIndex = scored.length > 1
    ? Math.max(1, Math.min(scored.length - 1, Math.floor(scored.length * (1 - holdoutFraction))))
    : 0;
  const train = scored.slice(0, splitIndex);
  const holdout = scored.slice(splitIndex);
  const holdoutStartAt = holdout[0]?.kickoff_at;
  const holdoutTotalTargets = holdoutStartAt
    ? targets.filter(target => Date.parse(target.kickoff_at) >= Date.parse(holdoutStartAt)).length
    : 0;
  const trainTotalTargets = Math.max(0, targets.length - holdoutTotalTargets);
  const overall = metricsFor(scored, targets.length);
  const trainMetrics = metricsFor(train, trainTotalTargets);
  const holdoutMetrics = metricsFor(holdout, holdoutTotalTargets);
  const perCompetition = [...targetCounts.values()]
    .sort((a, b) => a.country.localeCompare(b.country) || a.competition.localeCompare(b.competition))
    .map(group => ({
      country: group.country,
      competition: group.competition,
      target_fixtures: group.targets,
      predictions: group.predictions.length,
      metrics: metricsFor(group.predictions, group.targets),
    }));

  return {
    status: holdout.length >= minimumHoldout ? "completed" : "insufficient_data",
    model_id: "GLOBAL_POISSON_CHRONOLOGICAL_V1",
    generated_at: new Date().toISOString(),
    target_fixtures: targets.length,
    eligible_predictions: scored.length,
    skipped_for_history: Math.max(0, targets.length - scored.length),
    train: trainMetrics,
    holdout: holdoutMetrics,
    overall,
    chronological_split: {
      train_predictions: train.length,
      holdout_predictions: holdout.length,
      holdout_fraction: holdoutFraction,
      minimum_holdout_predictions: minimumHoldout,
    },
    per_competition: perCompetition,
    methodology: "Targets are ordered by kickoff. Each forecast uses only verified, pre-kickoff results from the same country and exact competition, with a conservative three-hour result-availability delay. The final chronological segment is held out and never used to tune model parameters.",
    limitations: [
      "This helper evaluates only targets and history supplied by its caller; it does not fetch or backfill provider data.",
      "A small holdout is reported as insufficient_data and must not be used to enable coupons.",
      "No bookmaker odds, expected value, stake, coupon return or profitability is calculated.",
      "Results are competition-specific; samples from different countries or competitions are not pooled for a model-quality claim.",
    ],
  };
}
