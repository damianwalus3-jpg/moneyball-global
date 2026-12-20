import type { D1DatabaseBinding } from "./d1-auth";
import {
  calibratedCouponRankingProbability,
  type CouponSelectionCalibrationGroup,
} from "../../src/lib/domain";
import { normalizeTeamName, teamNamesMatch } from "./api-football-team-matching";
import {
  EUROPEAN_ARCHIVE_HISTORY_START_AT,
  EUROPEAN_ARCHIVE_HISTORY_START_DATE,
  EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
  mergeEuropeanArchiveHistory,
} from "./d1-european-archive-history";
import {
  calculatePoissonPicks,
  modelCoverage,
  summarizeTeamForm,
  type HistoricalMatchRow,
  type PoissonModelOptions,
  type TeamFormSummary,
} from "./d1-prediction-engine";

export const EUROPEAN_ARCHIVE_BACKTEST_START_DATE = EUROPEAN_ARCHIVE_HISTORY_START_DATE;
export const EUROPEAN_ARCHIVE_BACKTEST_MAX_TARGET_FIXTURES = 200;
export const EUROPEAN_ARCHIVE_BACKTEST_MAX_FIXTURES_PER_LEAGUE_SEASON = 8;
const MIN_HISTORY_MATCHES_PER_TEAM = 4;
// Keep up to 80 chronological results per team, starting with 2025-01-01.
const MAX_ARCHIVE_MATCHES_PER_TEAM = EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM;

export interface EuropeanArchiveBacktestTarget {
  fixture_id: number;
  league_id: number;
  competition: string;
  country: string;
  kickoff_at: string;
  home_team: string;
  away_team: string;
  home_score: number;
  away_score: number;
}

export interface EuropeanArchiveBacktestMetrics {
  predictions: number;
  coverage_percent: number;
  accuracy_percent: number | null;
  brier_score: number | null;
  log_loss: number | null;
  calibration_error: number | null;
}

export interface CouponSelectionMetric {
  eligible_picks: number;
  wins: number;
  hit_rate_percent: number | null;
  coverage_percent: number;
  mean_probability_percent: number | null;
  brier_score: number | null;
  calibration_gap_percentage_points: number | null;
}

export interface CouponSelectionMetrics {
  overall: CouponSelectionMetric;
  markets: {
    "1X2": CouponSelectionMetric;
    "DOUBLE_CHANCE": CouponSelectionMetric;
    "GOALS": CouponSelectionMetric;
  };
}

export interface CouponSelectionComparison {
  threshold_probability_percent: number;
  paired_fixtures: number;
  baseline: CouponSelectionMetrics;
  candidates: Array<{
    half_life_days: number;
    paired_fixtures: number;
    metrics: CouponSelectionMetrics;
    overall_hit_rate_change_percentage_points: number | null;
    overall_brier_improvement: number | null;
    overall_coverage_change_percentage_points: number | null;
  }>;
  methodology: string;
  limitations: string;
}

export interface CouponCalibrationRankingBlock {
  paired_fixtures: number;
  baseline: CouponSelectionMetrics;
  calibrated: CouponSelectionMetrics;
  hit_rate_change_percentage_points: number | null;
  brier_improvement: number | null;
  coverage_change_percentage_points: number | null;
}

export interface CouponCalibrationRankingCandidate {
  penalty_strength: 0.25 | 0.5 | 0.75;
  development: CouponCalibrationRankingBlock;
  validation: CouponCalibrationRankingBlock;
  holdout: CouponCalibrationRankingBlock;
  development_gate: boolean;
  promotion_gate: { eligible: boolean; reason: string };
}

export interface CouponCalibrationRankingComparison {
  threshold_probability_percent: 65;
  minimum_selection_history: 30;
  minimum_bin_history: 10;
  paired_fixtures: number;
  baseline: CouponSelectionMetrics;
  candidates: CouponCalibrationRankingCandidate[];
  selected_penalty_strength: 0.25 | 0.5 | 0.75 | null;
  promotion_gate: { eligible: boolean; reason: string };
  methodology: string;
  limitations: string;
}

export interface CouponModelEnhancementCandidate {
  model_id: string;
  label: string;
  options: PoissonModelOptions;
  paired_fixtures: number;
  baseline_metrics: CouponSelectionMetrics;
  metrics: CouponSelectionMetrics;
  overall_hit_rate_change_percentage_points: number | null;
  overall_brier_improvement: number | null;
  overall_coverage_change_percentage_points: number | null;
  validation_paired_fixtures: number;
  validation_baseline_metrics: CouponSelectionMetrics;
  validation_metrics: CouponSelectionMetrics;
  validation_hit_rate_change_percentage_points: number | null;
  validation_brier_improvement: number | null;
  holdout_paired_fixtures: number;
  holdout_baseline_metrics: CouponSelectionMetrics;
  holdout_metrics: CouponSelectionMetrics;
  holdout_hit_rate_change_percentage_points: number | null;
  holdout_brier_improvement: number | null;
}

export interface CouponModelEnhancementComparison {
  baseline_model_id: string;
  baseline_label: string;
  paired_fixtures: number;
  baseline: CouponSelectionMetrics;
  candidates: CouponModelEnhancementCandidate[];
  xg_eligible_targets: number;
  methodology: string;
}

export interface EuropeanArchiveBacktestResponse {
  status: "completed" | "insufficient_data";
  generated_at: string;
  window_days: number;
  window_start_date: string;
  history_start_date: string;
  history_lookback_days: number;
  archive_fixtures_available: number;
  archive_results_available: number;
  target_fixtures: number;
  targets_with_archive_history: number;
  archive_history_links: number;
  archive_history_matches_used: number;
  baseline: EuropeanArchiveBacktestMetrics;
  with_archive: EuropeanArchiveBacktestMetrics;
  paired: {
    fixtures: number;
    baseline: EuropeanArchiveBacktestMetrics;
    with_archive: EuropeanArchiveBacktestMetrics;
    accuracy_change_percentage_points: number | null;
    brier_improvement: number | null;
    log_loss_improvement: number | null;
    calibration_error_improvement: number | null;
  };
  reliability: "small_sample" | "moderate_sample" | "large_sample";
  baseline_mode: "owner_verified" | "synthetic_limited_archive";
  owner_history_predictions_available: number;
  owner_history_minimum_predictions_required: number;
  history_depth_comparison?: EuropeanArchiveHistoryDepthComparison;
  history_read_strategy?: "indexed_candidates" | "per_fixture_batched_fallback";
  history_read_fallback_batches?: number;
  notes: string[];
}

export interface EuropeanArchiveHistoryDepthComparison {
  target_fixtures: number;
  paired_fixtures: number;
  history_10: EuropeanArchiveBacktestMetrics;
  history_80: EuropeanArchiveBacktestMetrics;
  archive_matches_used_10: number;
  archive_matches_used_80: number;
  accuracy_change_percentage_points: number | null;
  brier_improvement: number | null;
  log_loss_improvement: number | null;
  calibration_error_improvement: number | null;
  reliability: "small_sample" | "moderate_sample" | "large_sample";
  methodology: string;
  recency_weighting_comparison: {
    baseline_equal_weighted_80: EuropeanArchiveBacktestMetrics;
    paired_fixtures: number;
    venue_shrinkage_matches: number;
    candidates: Array<{
      half_life_days: number;
      paired_fixtures: number;
      metrics: EuropeanArchiveBacktestMetrics;
      accuracy_change_percentage_points: number | null;
      brier_improvement: number | null;
      log_loss_improvement: number | null;
      calibration_error_improvement: number | null;
    }>;
    methodology: string;
  };
  coupon_selection_comparison: CouponSelectionComparison;
  coupon_calibration_ranking_comparison: CouponCalibrationRankingComparison;
  coupon_model_enhancement_comparison: CouponModelEnhancementComparison;
  league_strength_comparison?: {
    baseline_equal_weighted_80: EuropeanArchiveBacktestMetrics;
    eligible_targets: number;
    paired_fixtures: number;
    minimum_league_history_matches: number;
    candidates: Array<{
      venue_shrinkage_matches: number;
      paired_fixtures: number;
      metrics: EuropeanArchiveBacktestMetrics;
      accuracy_change_percentage_points: number | null;
      brier_improvement: number | null;
      log_loss_improvement: number | null;
      calibration_error_improvement: number | null;
    }>;
    methodology: string;
  };
  elo_blend_comparison?: {
    baseline_equal_weighted_80: EuropeanArchiveBacktestMetrics;
    eligible_targets: number;
    paired_fixtures: number;
    k_factor: number;
    home_advantage_points: number;
    minimum_prior_matches_per_team: number;
    candidates: Array<{
      blend_weight: number;
      paired_fixtures: number;
      metrics: EuropeanArchiveBacktestMetrics;
      accuracy_change_percentage_points: number | null;
      brier_improvement: number | null;
      log_loss_improvement: number | null;
      calibration_error_improvement: number | null;
    }>;
    methodology: string;
  };
  probability_calibration_comparison: {
    baseline_equal_weighted_80: EuropeanArchiveBacktestMetrics;
    paired_fixtures: number;
    candidates: Array<{
      temperature: number;
      paired_fixtures: number;
      metrics: EuropeanArchiveBacktestMetrics;
      accuracy_change_percentage_points: number | null;
      brier_improvement: number | null;
      log_loss_improvement: number | null;
      calibration_error_improvement: number | null;
    }>;
    methodology: string;
  };
  dixon_coles_comparison: {
    baseline_independent_poisson_80: EuropeanArchiveBacktestMetrics;
    paired_fixtures: number;
    candidates: Array<{
      rho: number;
      paired_fixtures: number;
      metrics: EuropeanArchiveBacktestMetrics;
      accuracy_change_percentage_points: number | null;
      brier_improvement: number | null;
      log_loss_improvement: number | null;
      calibration_error_improvement: number | null;
    }>;
    methodology: string;
  };
}

type CouponPickMarket = "1X2" | "DOUBLE_CHANCE" | "GOALS";

interface ScoredCouponPick {
  market: CouponPickMarket;
  selection: string;
  probability: number;
  hit: boolean;
  ranking_probability?: number;
}

interface ScoredPrediction {
  fixture_id: number;
  archive_matches_used: number;
  actual: "1" | "X" | "2";
  predicted: "1" | "X" | "2";
  probabilities: Record<"1" | "X" | "2", number>;
  coupon_pick: ScoredCouponPick | null;
  coupon_market_picks: Record<CouponPickMarket, ScoredCouponPick | null>;
  coupon_selections: ScoredCouponPick[];
}

type PredictedMarketPick = ReturnType<typeof calculatePoissonPicks>[number];

/** The live Moneyball coupon threshold is strictly greater than 65%. */
export function isCouponSelectionProbabilityEligible(probability: number | null | undefined): boolean {
  return probability != null && Number.isFinite(probability) && probability > 65;
}

function couponPickHit(target: EuropeanArchiveBacktestTarget, market: CouponPickMarket, selection: string): boolean {
  const home = target.home_score;
  const away = target.away_score;
  const total = home + away;
  switch (market) {
    case "1X2":
      if (selection === "1") return home > away;
      if (selection === "X") return home === away;
      if (selection === "2") return away > home;
      return false;
    case "DOUBLE_CHANCE":
      if (selection === "1X") return home >= away;
      if (selection === "X2") return away >= home;
      if (selection === "12") return home !== away;
      return false;
    case "GOALS":
      switch (selection) {
        case "BTTS_YES": return home > 0 && away > 0;
        case "BTTS_NO": return home === 0 || away === 0;
        case "OVER_1.5": return total >= 2;
        case "UNDER_1.5": return total < 2;
        case "OVER_2.5": return total >= 3;
        case "UNDER_2.5": return total < 3;
        case "OVER_3.5": return total >= 4;
        case "UNDER_3.5": return total < 4;
        default: return false;
      }
  }
}

function bestCouponPick(
  target: EuropeanArchiveBacktestTarget,
  picks: PredictedMarketPick[],
  market?: CouponPickMarket,
): ScoredCouponPick | null {
  const best = picks
    .filter((pick) => isCouponSelectionProbabilityEligible(pick.probability) &&
      (market == null || pick.market === market))
    .reduce<PredictedMarketPick | null>((selected, pick) =>
      selected == null || pick.probability > selected.probability ? pick : selected, null);
  if (!best) return null;
  const probability = best.probability / 100;
  return {
    market: best.market,
    selection: best.selection,
    probability,
    hit: couponPickHit(target, best.market, best.selection),
  };
}

function safeInteger(value: unknown): number | null {
  if (value == null || value === "") return null;
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) ? numeric : null;
}

function safeExpectedGoals(value: unknown): number | null {
  const number = value == null || value === "" ? Number.NaN : Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 15 ? number : null;
}


function safeText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized ? normalized : null;
}

function describeD1Failure(error: unknown): string {
  const messages: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current != null && !seen.has(current); depth += 1) {
    seen.add(current);
    if (current instanceof Error) {
      if (current.message) messages.push(current.message);
      current = (current as Error & { cause?: unknown }).cause;
      continue;
    }
    if (typeof current === "object") {
      const value = current as { message?: unknown; cause?: unknown };
      if (typeof value.message === "string" && value.message) messages.push(value.message);
      current = value.cause;
      continue;
    }
    if (typeof current === "string" && current) messages.push(current);
    break;
  }
  return messages.length ? [...new Set(messages)].join(" | ").slice(0, 1200) : String(error).slice(0, 1200);
}

async function runD1BacktestStage<T>(stage: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw new Error("EUROPEAN_ARCHIVE_STAGE_FAILED:" + stage + ":" + describeD1Failure(error));
  }
}

function actualOutcome(homeScore: number, awayScore: number): "1" | "X" | "2" {
  return homeScore > awayScore ? "1" : homeScore === awayScore ? "X" : "2";
}

const MIN_LEAGUE_HISTORY_MATCHES_FOR_BASELINE = 20;
const LEAGUE_STRENGTH_SHRINKAGE_CANDIDATES = [4, 8, 12] as const;

function leagueGoalBaselineForTarget(
  target: EuropeanArchiveBacktestTarget,
  history: HistoricalMatchRow[],
): { home_goals_avg: number; away_goals_avg: number; matches: number } | null {
  if (!Number.isSafeInteger(target.league_id) || target.league_id === 0) return null;
  const cutoff = Date.parse(target.kickoff_at);
  if (!Number.isFinite(cutoff)) return null;
  let homeGoals = 0;
  let awayGoals = 0;
  let matches = 0;
  for (const row of history) {
    if (row.source_type !== "EUROPEAN_ARCHIVE" || row.league_id !== target.league_id ||
        row.home_score == null || row.away_score == null ||
        !Number.isSafeInteger(row.home_score) || !Number.isSafeInteger(row.away_score) ||
        row.home_score < 0 || row.away_score < 0) continue;
    const kickoff = Date.parse(String(row.kickoff_at ?? ""));
    if (!Number.isFinite(kickoff) || kickoff >= cutoff) continue;
    homeGoals += row.home_score;
    awayGoals += row.away_score;
    matches += 1;
  }
  if (matches < MIN_LEAGUE_HISTORY_MATCHES_FOR_BASELINE) return null;
  const homeGoalsAvg = homeGoals / matches;
  const awayGoalsAvg = awayGoals / matches;
  if (!Number.isFinite(homeGoalsAvg) || !Number.isFinite(awayGoalsAvg) ||
      homeGoalsAvg < 0.3 || homeGoalsAvg > 4.5 ||
      awayGoalsAvg < 0.2 || awayGoalsAvg > 4.0) return null;
  return { home_goals_avg: homeGoalsAvg, away_goals_avg: awayGoalsAvg, matches };
}


export interface ChronologicalLeagueEloSnapshot {
  home_expectation: number;
  home_rating: number;
  away_rating: number;
  home_matches: number;
  away_matches: number;
}

const sortedArchiveHistoryCache = new WeakMap<HistoricalMatchRow[], HistoricalMatchRow[]>();

function sortedArchiveHistory(rows: HistoricalMatchRow[]): HistoricalMatchRow[] {
  const cached = sortedArchiveHistoryCache.get(rows);
  if (cached) return cached;
  const sorted = [...rows].sort((a, b) =>
    Date.parse(String(a.kickoff_at ?? "")) - Date.parse(String(b.kickoff_at ?? "")) ||
    String(a.id).localeCompare(String(b.id)));
  sortedArchiveHistoryCache.set(rows, sorted);
  return sorted;
}

/**
 * Rebuild a target league's Elo ratings only from finished archive matches
 * strictly before the target kickoff. No present-day rating snapshot is used.
 */
export function calculateChronologicalLeagueElo(
  target: EuropeanArchiveBacktestTarget,
  historyRows: HistoricalMatchRow[],
  kFactor = 20,
  homeAdvantagePoints = 60,
): ChronologicalLeagueEloSnapshot | null {
  const cutoff = Date.parse(target.kickoff_at);
  if (!Number.isFinite(cutoff) || !Number.isSafeInteger(target.league_id) ||
      target.league_id === 0 || !Number.isFinite(kFactor) || kFactor <= 0 ||
      !Number.isFinite(homeAdvantagePoints) || homeAdvantagePoints < 0 || homeAdvantagePoints > 200) return null;
  const country = normalizeCountry(target.country);
  const targetHome = normalizeTeamName(target.home_team);
  const targetAway = normalizeTeamName(target.away_team);
  if (!targetHome || !targetAway || targetHome === targetAway) return null;

  const teams = new Map<string, { rating: number; matches: number }>();
  const getTeam = (name: string) => {
    const current = teams.get(name);
    if (current) return current;
    const created = { rating: 1500, matches: 0 };
    teams.set(name, created);
    return created;
  };

  for (const row of sortedArchiveHistory(historyRows)) {
    if (row.source_type !== "EUROPEAN_ARCHIVE" || row.league_id !== target.league_id ||
        normalizeCountry(String(row.country ?? "")) !== country ||
        row.home_score == null || row.away_score == null ||
        !Number.isSafeInteger(row.home_score) || !Number.isSafeInteger(row.away_score) ||
        row.home_score < 0 || row.away_score < 0) continue;
    const kickoff = Date.parse(String(row.kickoff_at ?? ""));
    if (!Number.isFinite(kickoff)) continue;
    if (kickoff >= cutoff) break;
    if (kickoff < Date.parse(EUROPEAN_ARCHIVE_HISTORY_START_AT)) continue;
    const homeName = normalizeTeamName(row.home_team);
    const awayName = normalizeTeamName(row.away_team);
    if (!homeName || !awayName || homeName === awayName) continue;

    const home = getTeam(homeName);
    const away = getTeam(awayName);
    const expectedHome = 1 / (1 + Math.pow(10, -((home.rating + homeAdvantagePoints - away.rating) / 400)));
    const actualHome = row.home_score > row.away_score ? 1 : row.home_score === row.away_score ? 0.5 : 0;
    const ratingChange = kFactor * (actualHome - expectedHome);
    home.rating += ratingChange;
    away.rating -= ratingChange;
    home.matches += 1;
    away.matches += 1;
  }

  const home = teams.get(targetHome);
  const away = teams.get(targetAway);
  if (!home || !away || home.matches < 3 || away.matches < 3) return null;
  const homeExpectation = 1 / (1 + Math.pow(10, -((home.rating + homeAdvantagePoints - away.rating) / 400)));
  return {
    home_expectation: homeExpectation,
    home_rating: home.rating,
    away_rating: away.rating,
    home_matches: home.matches,
    away_matches: away.matches,
  };
}

interface PreparedTeamForms {
  home: TeamFormSummary;
  away: TeamFormSummary;
}

function prepareTeamForms(
  target: EuropeanArchiveBacktestTarget,
  history: HistoricalMatchRow[],
  maxMatches: number,
): PreparedTeamForms {
  return {
    home: summarizeTeamForm(history, target.home_team, target.kickoff_at, undefined, target.country, maxMatches),
    away: summarizeTeamForm(history, target.away_team, target.kickoff_at, undefined, target.country, maxMatches),
  };
}

function scorePrediction(
  fixtureId: number,
  target: EuropeanArchiveBacktestTarget,
  history: HistoricalMatchRow[],
  maxMatches = EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
  modelOptions?: PoissonModelOptions,
  preparedForms?: PreparedTeamForms,
): ScoredPrediction | null {
  // One chronological form summary per team/fixture is reused by every
  // experimental parameter. Only the Poisson rates change between candidates.
  const {home, away} = preparedForms ?? prepareTeamForms(target, history, maxMatches);
  const coverage = modelCoverage(home, away);
  if (home.matches < MIN_HISTORY_MATCHES_PER_TEAM ||
      away.matches < MIN_HISTORY_MATCHES_PER_TEAM ||
      coverage < 55) return null;

  const picks = calculatePoissonPicks(home, away, modelOptions);
  const couponPick = bestCouponPick(target, picks);
  const couponSelections: ScoredCouponPick[] = picks
    .filter((pick) => isCouponSelectionProbabilityEligible(pick.probability))
    .map((pick) => ({
      market: pick.market,
      selection: pick.selection,
      probability: pick.probability / 100,
      hit: couponPickHit(target, pick.market, pick.selection),
    }));
  const couponMarketPicks: Record<CouponPickMarket, ScoredCouponPick | null> = {
    "1X2": bestCouponPick(target, picks, "1X2"),
    "DOUBLE_CHANCE": bestCouponPick(target, picks, "DOUBLE_CHANCE"),
    "GOALS": bestCouponPick(target, picks, "GOALS"),
  };
  const probabilities: Record<"1" | "X" | "2", number> = { "1": 0, X: 0, "2": 0 };
  for (const pick of picks) {
    if (pick.market === "1X2" && (pick.selection === "1" || pick.selection === "X" || pick.selection === "2")) {
      probabilities[pick.selection] = pick.probability / 100;
    }
  }
  const total = probabilities["1"] + probabilities.X + probabilities["2"];
  if (!Number.isFinite(total) || total <= 0) return null;
  probabilities["1"] /= total;
  probabilities.X /= total;
  probabilities["2"] /= total;
  const predicted = (["1", "X", "2"] as ("1" | "X" | "2")[])
    .sort((left, right) => probabilities[right] - probabilities[left])[0];
  if (!predicted) return null;
  const archiveMatchesUsed = new Set(
    [...home.recent_matches, ...away.recent_matches]
      .filter((game) => game.source_type === "EUROPEAN_ARCHIVE")
      .map((game) => game.source_match_id)
      .filter((id): id is string => Boolean(id)),
  ).size;

  return {
    fixture_id: fixtureId,
    archive_matches_used: archiveMatchesUsed,
    actual: actualOutcome(target.home_score, target.away_score),
    predicted,
    probabilities,
    coupon_pick: couponPick,
    coupon_market_picks: couponMarketPicks,
    coupon_selections: couponSelections,
  };
}

function metricsFor(
  rows: ScoredPrediction[],
  totalTargets: number,
): EuropeanArchiveBacktestMetrics {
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
    const classes = ["1", "X", "2"] as const;
    for (const outcome of classes) {
      const expected = row.actual === outcome ? 1 : 0;
      brierTotal += (row.probabilities[outcome] - expected) ** 2;
    }
    logLossTotal += -Math.log(Math.max(0.000001, Math.min(1, row.probabilities[row.actual])));
    const confidence = row.probabilities[row.predicted];
    const binIndex = Math.min(9, Math.floor(confidence * 10));
    const bin = bins[binIndex];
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

function couponSelectionMetric(
  rows: ScoredPrediction[],
  totalTargets: number,
  select: (row: ScoredPrediction) => ScoredCouponPick | null,
): CouponSelectionMetric {
  const picks = rows.flatMap((row) => {
    const pick = select(row);
    return pick ? [pick] : [];
  });
  if (!picks.length) {
    return {
      eligible_picks: 0,
      wins: 0,
      hit_rate_percent: null,
      coverage_percent: 0,
      mean_probability_percent: null,
      brier_score: null,
      calibration_gap_percentage_points: null,
    };
  }
  const wins = picks.filter((pick) => pick.hit).length;
  const hitRate = wins / picks.length;
  const meanProbability = picks.reduce((sum, pick) => sum + pick.probability, 0) / picks.length;
  const brier = picks.reduce((sum, pick) => sum + (pick.probability - (pick.hit ? 1 : 0)) ** 2, 0) / picks.length;
  return {
    eligible_picks: picks.length,
    wins,
    hit_rate_percent: Math.round(hitRate * 1000) / 10,
    coverage_percent: totalTargets ? Math.round((picks.length / totalTargets) * 1000) / 10 : 0,
    mean_probability_percent: Math.round(meanProbability * 1000) / 10,
    brier_score: Math.round(brier * 10000) / 10000,
    calibration_gap_percentage_points: Math.round(Math.abs(meanProbability - hitRate) * 1000) / 10,
  };
}

function couponSelectionMetricsForRows(
  rows: ScoredPrediction[],
  totalTargets: number,
): CouponSelectionMetrics {
  return {
    overall: couponSelectionMetric(rows, totalTargets, (row) => row.coupon_pick),
    markets: {
      "1X2": couponSelectionMetric(rows, totalTargets, (row) => row.coupon_market_picks["1X2"]),
      "DOUBLE_CHANCE": couponSelectionMetric(rows, totalTargets, (row) => row.coupon_market_picks["DOUBLE_CHANCE"]),
      "GOALS": couponSelectionMetric(rows, totalTargets, (row) => row.coupon_market_picks["GOALS"]),
    },
  };
}

/**
 * Compare the ten-match baseline with the proposed 80-match 2025+ history
 * on identical chronological target fixtures. Read-only and without look-ahead.
 */
export function evaluateEuropeanArchiveHistoryDepthBacktest(
  targetsInput: EuropeanArchiveBacktestTarget[],
  archiveHistory: Map<number, HistoricalMatchRow[]>,
  options: { includeLeagueStrength?: boolean; includeElo?: boolean } = {},
): EuropeanArchiveHistoryDepthComparison {
  const targets = [...targetsInput].sort((a, b) =>
    Date.parse(a.kickoff_at) - Date.parse(b.kickoff_at) || a.fixture_id - b.fixture_id);
  const tenMatchRows: ScoredPrediction[] = [];
  const eightyMatchRows: ScoredPrediction[] = [];
  const recencyHalfLives = [180, 365, 730] as const;
  const recencyRows = new Map<number, ScoredPrediction[]>(recencyHalfLives.map((halfLife) => [halfLife, []]));
  const dixonColesRhos = [-0.03, -0.06, -0.09, -0.12] as const;
  const dixonColesRows = new Map<number, ScoredPrediction[]>(dixonColesRhos.map((rho) => [rho, []]));
  const probabilityTemperatures = [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.75, 2] as const;
  const calibrationRows = new Map<number, ScoredPrediction[]>(probabilityTemperatures.map((temperature) => [temperature, []]));
  const couponCalibrationRows = new Map<number, ScoredPrediction[]>(probabilityTemperatures.map((temperature) => [temperature, []]));
  const couponDixonColesRows = new Map<number, ScoredPrediction[]>(dixonColesRhos.map((rho) => [rho, []]));
  const leagueStrengthRows = new Map<number, ScoredPrediction[]>(
    LEAGUE_STRENGTH_SHRINKAGE_CANDIDATES.map((prior) => [prior, []]),
  );
  const eloBlendWeights = [0.1, 0.2, 0.3] as const;
  const eloBlendRows = new Map<number, ScoredPrediction[]>(eloBlendWeights.map((weight) => [weight, []]));
  const couponEloBlendRows = new Map<number, ScoredPrediction[]>(eloBlendWeights.map((weight) => [weight, []]));
  const xgBlendWeights = [0.2, 0.35, 0.5] as const;
  const xgBlendRows = new Map<number, ScoredPrediction[]>(xgBlendWeights.map((weight) => [weight, []]));
  let xgEligibleTargets = 0;
  let eloEligibleTargets = 0;
  let leagueStrengthEligibleTargets = 0;
  let archiveMatchesUsed10 = 0;
  let archiveMatchesUsed80 = 0;

  for (const target of targets) {
    const history = eligibleArchiveHistoryForTarget(
      target,
      archiveHistory.get(target.fixture_id) ?? [],
    );
    const prepared10 = prepareTeamForms(target, history, 10);
    const prepared80 = prepareTeamForms(target, history, EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM);
    if (prepared80.home.xg_matches >= 4 && prepared80.away.xg_matches >= 4 &&
        prepared80.home.avg_xg_for != null && prepared80.home.avg_xg_against != null &&
        prepared80.away.avg_xg_for != null && prepared80.away.avg_xg_against != null) {
      xgEligibleTargets += 1;
    }
    const ten = scorePrediction(target.fixture_id, target, history, 10, undefined, prepared10);
    const eighty = scorePrediction(target.fixture_id, target, history,
      EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM, undefined, prepared80);
    for (const halfLife of recencyHalfLives) {
      const candidate = scorePrediction(target.fixture_id, target, history, EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
        {recency_half_life_days: halfLife, venue_shrinkage_matches: 4}, prepared80);
      if (candidate) recencyRows.get(halfLife)?.push(candidate);
    }
    for (const rho of dixonColesRhos) {
      const candidate = scorePrediction(target.fixture_id, target, history, EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
        {dixon_coles_rho: rho}, prepared80);
      if (candidate) dixonColesRows.get(rho)?.push(candidate);
      const couponCandidate = scorePrediction(target.fixture_id, target, history, EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
        {recency_half_life_days: 730, venue_shrinkage_matches: 4, dixon_coles_rho: rho}, prepared80);
      if (couponCandidate) couponDixonColesRows.get(rho)?.push(couponCandidate);
    }
    for (const temperature of probabilityTemperatures) {
      const candidate = scorePrediction(target.fixture_id, target, history, EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
        {probability_temperature: temperature}, prepared80);
      if (candidate) calibrationRows.get(temperature)?.push(candidate);
      const couponCandidate = scorePrediction(target.fixture_id, target, history, EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
        {recency_half_life_days: 730, venue_shrinkage_matches: 4, probability_temperature: temperature}, prepared80);
      if (couponCandidate) couponCalibrationRows.get(temperature)?.push(couponCandidate);
    }
    for (const weight of xgBlendWeights) {
      const candidate = scorePrediction(target.fixture_id, target, history,
        EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM, {
          recency_half_life_days: 730,
          venue_shrinkage_matches: 4,
          xg_blend_weight: weight,
        }, prepared80);
      if (candidate) xgBlendRows.get(weight)?.push(candidate);
    }
    if (options.includeElo) {
      const eloSnapshot = calculateChronologicalLeagueElo(target, archiveHistory.get(target.fixture_id) ?? []);
      if (eloSnapshot) {
        eloEligibleTargets += 1;
        for (const weight of eloBlendWeights) {
          const candidate = scorePrediction(target.fixture_id, target, history,
            EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM, {
              elo_home_expectation: eloSnapshot.home_expectation,
              elo_blend_weight: weight,
            }, prepared80);
          if (candidate) eloBlendRows.get(weight)?.push(candidate);
          const couponCandidate = scorePrediction(target.fixture_id, target, history,
            EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM, {
              recency_half_life_days: 730,
              venue_shrinkage_matches: 4,
              elo_home_expectation: eloSnapshot.home_expectation,
              elo_blend_weight: weight,
            }, prepared80);
          if (couponCandidate) couponEloBlendRows.get(weight)?.push(couponCandidate);
        }
      }
    }
    if (options.includeLeagueStrength) {
      const leagueBaseline = leagueGoalBaselineForTarget(target, history);
      if (leagueBaseline) {
        leagueStrengthEligibleTargets += 1;
        for (const prior of LEAGUE_STRENGTH_SHRINKAGE_CANDIDATES) {
          const candidate = scorePrediction(target.fixture_id, target, history,
            EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM, {
              league_home_goals_avg: leagueBaseline.home_goals_avg,
              league_away_goals_avg: leagueBaseline.away_goals_avg,
              venue_shrinkage_matches: prior,
            }, prepared80);
          if (candidate) leagueStrengthRows.get(prior)?.push(candidate);
        }
      }
    }
    if (ten) {
      tenMatchRows.push(ten);
      archiveMatchesUsed10 += ten.archive_matches_used;
    }
    if (eighty) {
      eightyMatchRows.push(eighty);
      archiveMatchesUsed80 += eighty.archive_matches_used;
    }
  }

  const tenByFixture = new Map(tenMatchRows.map((row) => [row.fixture_id, row]));
  const eightyByFixture = new Map(eightyMatchRows.map((row) => [row.fixture_id, row]));
  const paired10: ScoredPrediction[] = [];
  const paired80: ScoredPrediction[] = [];
  for (const target of targets) {
    const ten = tenByFixture.get(target.fixture_id);
    const eighty = eightyByFixture.get(target.fixture_id);
    if (!ten || !eighty) continue;
    paired10.push(ten);
    paired80.push(eighty);
  }

  const tenMetrics = metricsFor(paired10, paired10.length);
  const eightyMetrics = metricsFor(paired80, paired80.length);
  const delta = (left: number | null, right: number | null): number | null =>
    left == null || right == null ? null : Math.round((right - left) * 1000) / 1000;

  const recencyBaseline = metricsFor(paired80, paired80.length);
  const recencyCandidates = recencyHalfLives.map((halfLife) => {
    const candidateByFixture = new Map((recencyRows.get(halfLife) ?? []).map((row) => [row.fixture_id, row]));
    const pairedBaselineRows: ScoredPrediction[] = [];
    const pairedCandidateRows: ScoredPrediction[] = [];
    for (const target of targets) {
      const baseline = eightyByFixture.get(target.fixture_id);
      const candidate = candidateByFixture.get(target.fixture_id);
      if (!baseline || !candidate) continue;
      pairedBaselineRows.push(baseline);
      pairedCandidateRows.push(candidate);
    }
    const baselineMetrics = metricsFor(pairedBaselineRows, pairedBaselineRows.length);
    const candidateMetrics = metricsFor(pairedCandidateRows, pairedCandidateRows.length);
    return {
      half_life_days: halfLife,
      paired_fixtures: pairedCandidateRows.length,
      metrics: candidateMetrics,
      accuracy_change_percentage_points: delta(baselineMetrics.accuracy_percent, candidateMetrics.accuracy_percent),
      brier_improvement: delta(candidateMetrics.brier_score, baselineMetrics.brier_score),
      log_loss_improvement: delta(candidateMetrics.log_loss, baselineMetrics.log_loss),
      calibration_error_improvement: delta(candidateMetrics.calibration_error, baselineMetrics.calibration_error),
    };
  });
  // Evaluate the probability-qualified candidate actually closest to coupon use:
  // at most one highest-probability pick per fixture, plus a separate market breakdown.
  // All models are scored on the same fixtures for which the baseline and every recency
  // candidate produced a forecast.
  const recencyRowsByHalfLife = new Map(recencyHalfLives.map((halfLife) => [
    halfLife,
    new Map((recencyRows.get(halfLife) ?? []).map((row) => [row.fixture_id, row])),
  ] as const));
  const couponCommonFixtureIds = targets.flatMap((target) => {
    const fixtureId = target.fixture_id;
    if (!eightyByFixture.has(fixtureId)) return [];
    return recencyHalfLives.every((halfLife) => recencyRowsByHalfLife.get(halfLife)?.has(fixtureId))
      ? [fixtureId] : [];
  });
  const couponBaselineRows = couponCommonFixtureIds.flatMap((fixtureId) => {
    const row = eightyByFixture.get(fixtureId);
    return row ? [row] : [];
  });
  const couponBaselineMetrics = couponSelectionMetricsForRows(couponBaselineRows, couponCommonFixtureIds.length);
  const couponSelectionCandidates = recencyHalfLives.map((halfLife) => {
    const rowsByFixture = recencyRowsByHalfLife.get(halfLife);
    const candidateRows = couponCommonFixtureIds.flatMap((fixtureId) => {
      const row = rowsByFixture?.get(fixtureId);
      return row ? [row] : [];
    });
    const metrics = couponSelectionMetricsForRows(candidateRows, couponCommonFixtureIds.length);
    const hitRateChange = delta(
      couponBaselineMetrics.overall.hit_rate_percent,
      metrics.overall.hit_rate_percent,
    );
    const brierImprovement = couponBaselineMetrics.overall.brier_score == null || metrics.overall.brier_score == null
      ? null
      : Math.round((couponBaselineMetrics.overall.brier_score - metrics.overall.brier_score) * 1000) / 1000;
    return {
      half_life_days: halfLife,
      paired_fixtures: candidateRows.length,
      metrics,
      overall_hit_rate_change_percentage_points: hitRateChange,
      overall_brier_improvement: brierImprovement,
      overall_coverage_change_percentage_points: delta(
        couponBaselineMetrics.overall.coverage_percent,
        metrics.overall.coverage_percent,
      ),
    };
  });
  const couponSelectionComparison: CouponSelectionComparison = {
    threshold_probability_percent: 65,
    paired_fixtures: couponCommonFixtureIds.length,
    baseline: couponBaselineMetrics,
    candidates: couponSelectionCandidates,
    methodology: "Dla każdego zakończonego meczu model generuje typy 1X2, Double Chance i GOALS. W podstawowym wyniku zostaje najwyższe prawdopodobieństwo ściśle powyżej 65%, maksymalnie jeden typ na mecz (tak jak przy blokadzie ponownego użycia meczu w generatorze kuponów). Dodatkowo oceniamy najlepszy kwalifikujący się typ osobno w każdym rynku. Porównanie jest chronologiczne i parowane na identycznych meczach.",
    limitations: "To test jakości prawdopodobieństw w puli kuponowej, nie pełna symulacja kuponu: archiwum nie ma wiarygodnych historycznych kursów, więc nie da się odtworzyć filtra EV >= +3%, świeżości kursów, dokładnego składu kuponów, ROI ani zysku.",
  };
  // Compare refinements on top of the model that is now live: 730-day recency
  // weighting. Every candidate and its baseline are scored on the exact same
  // fixtures, and coupon metrics use the strict live threshold P > 65%.
  const liveCouponBaselineByFixture = new Map((recencyRows.get(730) ?? []).map((row) => [row.fixture_id, row]));
  const developmentEnd = Math.floor(targets.length * 0.6);
  const validationEnd = Math.floor(targets.length * 0.8);

  // Walk-forward market/selection overconfidence penalty. Every target sees
  // only completed earlier targets, and several fixed penalty strengths are
  // compared without changing the model's stored probability.
  const calibrationHistory = new Map<string, Array<{ probability_percent: number; hit: boolean }>>();
  const penaltyStrengths = [0.25, 0.5, 0.75] as const;
  const calibratedRowsByStrength = new Map<number, ScoredPrediction[]>(
    penaltyStrengths.map((strength) => [strength, []]),
  );
  const calibrationKey = (pick: ScoredCouponPick) => pick.market + "|" + pick.selection;
  const buildCalibrationGroup = (
    pick: ScoredCouponPick,
    observations: Array<{ probability_percent: number; hit: boolean }>,
  ): CouponSelectionCalibrationGroup | null => {
    if (!observations.length) return null;
    const wins = observations.filter((item) => item.hit).length;
    const meanProbability = observations.reduce((sum, item) => sum + item.probability_percent, 0) / observations.length;
    const bins: CouponSelectionCalibrationGroup["bins"] = [];
    for (let lower = 65; lower < 100; lower += 5) {
      const upper = lower + 5;
      const inBin = observations.filter((item) =>
        item.probability_percent >= lower &&
        (upper === 100 ? item.probability_percent <= upper : item.probability_percent < upper)
      );
      if (!inBin.length) continue;
      bins.push({
        lower_percent: lower,
        upper_percent: upper,
        sample: inBin.length,
        mean_probability_percent: inBin.reduce((sum, item) => sum + item.probability_percent, 0) / inBin.length,
        observed_hit_rate_percent: inBin.filter((item) => item.hit).length / inBin.length * 100,
      });
    }
    return {
      market: pick.market,
      selection: pick.selection,
      sample: observations.length,
      hit_rate_percent: wins / observations.length * 100,
      mean_probability_percent: meanProbability,
      bins,
    };
  };
  const makePenalizedRow = (row: ScoredPrediction, strength: number): ScoredPrediction => {
    const ranked = row.coupon_selections.map((pick) => {
      const observations = calibrationHistory.get(calibrationKey(pick)) ?? [];
      const group = observations.length ? buildCalibrationGroup(pick, observations) : null;
      const adjustedProbability = calibratedCouponRankingProbability(
        pick.probability * 100,
        pick.market,
        pick.selection,
        group ? [group] : [],
        strength,
      );
      return {
        pick,
        adjusted_probability: adjustedProbability ?? pick.probability * 100,
      };
    }).filter((item) => item.pick.probability * 100 > 65 && item.adjusted_probability > 65)
      .sort((left, right) =>
        right.adjusted_probability - left.adjusted_probability ||
        right.pick.probability - left.pick.probability
      );
    const choose = (market?: CouponPickMarket): ScoredCouponPick | null => {
      const best = ranked.find((item) => market == null || item.pick.market === market);
      if (!best) return null;
      return {
        ...best.pick,
        // Keep the original model probability for Brier/EV; adjusted P is
        // a ranking signal only and is never written into Prediction.probability.
        ranking_probability: best.adjusted_probability / 100,
      };
    };
    return {
      ...row,
      coupon_pick: choose(),
      coupon_market_picks: {
        "1X2": choose("1X2"),
        "DOUBLE_CHANCE": choose("DOUBLE_CHANCE"),
        "GOALS": choose("GOALS"),
      },
    };
  };

  for (const target of targets) {
    const baseline = liveCouponBaselineByFixture.get(target.fixture_id);
    if (!baseline) continue;

    // Freeze each candidate ranking before adding the current fixture result.
    for (const strength of penaltyStrengths) {
      calibratedRowsByStrength.get(strength)?.push(makePenalizedRow(baseline, strength));
    }

    for (const pick of baseline.coupon_selections) {
      const key = calibrationKey(pick);
      const observations = calibrationHistory.get(key) ?? [];
      observations.push({
        probability_percent: pick.probability * 100,
        hit: pick.hit,
      });
      calibrationHistory.set(key, observations);
    }
  }

  const calibrationBlock = (
    rowsByStrength: Map<number, ScoredPrediction[]>,
    start: number,
    end: number,
  ): CouponCalibrationRankingBlock => {
    const blockTargets = targets.slice(start, end);
    const fixtureIds = blockTargets.flatMap((target) =>
      liveCouponBaselineByFixture.has(target.fixture_id) ? [target.fixture_id] : []);
    const baselineRows = fixtureIds.flatMap((fixtureId) => {
      const row = liveCouponBaselineByFixture.get(fixtureId);
      return row ? [row] : [];
    });
    const penalizedByFixture = new Map((rowsByStrength.values().next().value ?? [])
      .map((row) => [row.fixture_id, row]));
    const strengthRows = rowsByStrength.get([...rowsByStrength.keys()][0] ?? 0);
    void penalizedByFixture;
    void strengthRows;
    return {
      paired_fixtures: fixtureIds.length,
      baseline: couponSelectionMetricsForRows(baselineRows, fixtureIds.length),
      calibrated: { overall: { eligible_picks: 0, wins: 0, hit_rate_percent: null, coverage_percent: 0, mean_probability_percent: null, brier_score: null, calibration_gap_percentage_points: null },
        markets: {
          "1X2": { eligible_picks: 0, wins: 0, hit_rate_percent: null, coverage_percent: 0, mean_probability_percent: null, brier_score: null, calibration_gap_percentage_points: null },
          "DOUBLE_CHANCE": { eligible_picks: 0, wins: 0, hit_rate_percent: null, coverage_percent: 0, mean_probability_percent: null, brier_score: null, calibration_gap_percentage_points: null },
          "GOALS": { eligible_picks: 0, wins: 0, hit_rate_percent: null, coverage_percent: 0, mean_probability_percent: null, brier_score: null, calibration_gap_percentage_points: null },
        }},
      hit_rate_change_percentage_points: null,
      brier_improvement: null,
      coverage_change_percentage_points: null,
    };
  };
  const calibrationBlockForStrength = (strength: number, start: number, end: number): CouponCalibrationRankingBlock => {
    const blockTargets = targets.slice(start, end);
    const rowsByFixture = new Map((calibratedRowsByStrength.get(strength) ?? []).map((row) => [row.fixture_id, row]));
    const fixtureIds = blockTargets.flatMap((target) =>
      liveCouponBaselineByFixture.has(target.fixture_id) && rowsByFixture.has(target.fixture_id)
        ? [target.fixture_id]
        : []);
    const baselineRows = fixtureIds.flatMap((fixtureId) => {
      const row = liveCouponBaselineByFixture.get(fixtureId);
      return row ? [row] : [];
    });
    const candidateRows = fixtureIds.flatMap((fixtureId) => {
      const row = rowsByFixture.get(fixtureId);
      return row ? [row] : [];
    });
    const baseline = couponSelectionMetricsForRows(baselineRows, fixtureIds.length);
    const calibrated = couponSelectionMetricsForRows(candidateRows, fixtureIds.length);
    return {
      paired_fixtures: fixtureIds.length,
      baseline,
      calibrated,
      hit_rate_change_percentage_points: delta(
        baseline.overall.hit_rate_percent,
        calibrated.overall.hit_rate_percent,
      ),
      brier_improvement: baseline.overall.brier_score == null || calibrated.overall.brier_score == null
        ? null
        : Math.round((baseline.overall.brier_score - calibrated.overall.brier_score) * 1000) / 1000,
      coverage_change_percentage_points: delta(
        baseline.overall.coverage_percent,
        calibrated.overall.coverage_percent,
      ),
    };
  };
  const calibrationBlockPasses = (block: CouponCalibrationRankingBlock) => {
    const baselinePicks = block.baseline.overall.eligible_picks;
    const calibratedPicks = block.calibrated.overall.eligible_picks;
    return baselinePicks >= 30 && calibratedPicks >= 30 &&
      calibratedPicks >= Math.ceil(baselinePicks * 0.8) &&
      block.hit_rate_change_percentage_points != null &&
      block.hit_rate_change_percentage_points > 0 &&
      block.brier_improvement != null && block.brier_improvement >= -0.01;
  };
  const couponCalibrationRankingCandidates: CouponCalibrationRankingCandidate[] = penaltyStrengths.map((strength) => {
    const development = calibrationBlockForStrength(strength, 0, developmentEnd);
    const validation = calibrationBlockForStrength(strength, developmentEnd, validationEnd);
    const holdout = calibrationBlockForStrength(strength, validationEnd, targets.length);
    return {
      penalty_strength: strength,
      development,
      validation,
      holdout,
      development_gate: calibrationBlockPasses(development),
      promotion_gate: {
        eligible: calibrationBlockPasses(development) &&
          calibrationBlockPasses(validation) &&
          calibrationBlockPasses(holdout),
        reason: calibrationBlockPasses(development) &&
          calibrationBlockPasses(validation) &&
          calibrationBlockPasses(holdout)
          ? "Penalty-only ranking improves hit rate in all chronological blocks and preserves coverage/Brier."
          : "Penalty-only ranking fails the sample, coverage, hit-rate or Brier gate in at least one chronological block.",
      },
    };
  });
  const selectedCouponCalibration = couponCalibrationRankingCandidates
    .filter((candidate) => candidate.development_gate)
    .sort((left, right) =>
      (right.development.hit_rate_change_percentage_points ?? -Infinity) -
        (left.development.hit_rate_change_percentage_points ?? -Infinity) ||
      (right.development.brier_improvement ?? -Infinity) -
        (left.development.brier_improvement ?? -Infinity)
    )[0] ?? null;
  const couponCalibrationRankingBaseline = couponSelectionMetricsForRows(
    [...liveCouponBaselineByFixture.values()],
    liveCouponBaselineByFixture.size,
  );
  const couponCalibrationPromotionEligible = Boolean(selectedCouponCalibration?.promotion_gate.eligible);
  const couponCalibrationRankingComparison: CouponCalibrationRankingComparison = {
    threshold_probability_percent: 65,
    minimum_selection_history: 30,
    minimum_bin_history: 10,
    paired_fixtures: liveCouponBaselineByFixture.size,
    baseline: couponCalibrationRankingBaseline,
    candidates: couponCalibrationRankingCandidates,
    selected_penalty_strength: selectedCouponCalibration?.penalty_strength ?? null,
    promotion_gate: {
      eligible: couponCalibrationPromotionEligible,
      reason: couponCalibrationPromotionEligible
        ? "Development-selected penalty-only ranking also improves validation and untouched holdout."
        : selectedCouponCalibration
          ? "Best penalty-only variant on development failed validation or untouched holdout."
          : "No penalty-only variant passed development sample, hit-rate, coverage and Brier criteria.",
    },
    methodology: "Walk-forward calibration per market/selection uses strictly earlier target results. A market/selection is eligible only after 30 earlier observations; a 5 pp bin needs 10 observations. Only overconfidence is penalized (never boost underconfidence), with fixed strengths 25%, 50%, 75%. The adjusted score is ranking-only; original Poisson probability remains used for displayed P, Brier and EV. Raw P>65 and adjusted ranking P>65 are both required.",
    limitations: "Archive has no historical bookmaker prices, so historical EV>=+3%, odds freshness, actual coupon construction and ROI cannot be replayed. This is a ranking diagnostic on the probability-qualified shortlist, not proof of profit.",
  };
  const chronologicalBlockByFixture = new Map<number, "development" | "validation" | "holdout">(
    targets.map((target, index) => [
      target.fixture_id,
      index < developmentEnd ? "development" : index < validationEnd ? "validation" : "holdout",
    ]),
  );
  const buildCouponEnhancementCandidate = (
    modelId: string,
    label: string,
    modelOptions: PoissonModelOptions,
    candidateRows: ScoredPrediction[],
  ): CouponModelEnhancementCandidate => {
    const candidateByFixture = new Map(candidateRows.map((row) => [row.fixture_id, row]));
    const pairedIds = targets.flatMap((target) =>
      liveCouponBaselineByFixture.has(target.fixture_id) && candidateByFixture.has(target.fixture_id)
        ? [target.fixture_id]
        : []);
    const metricsForBlock = (block: "development" | "validation" | "holdout") => {
      const ids = pairedIds.filter((id) => chronologicalBlockByFixture.get(id) === block);
      const baselineRows = ids.flatMap((id) => {
        const row = liveCouponBaselineByFixture.get(id);
        return row ? [row] : [];
      });
      const candidateBlockRows = ids.flatMap((id) => {
        const row = candidateByFixture.get(id);
        return row ? [row] : [];
      });
      const baselineMetrics = couponSelectionMetricsForRows(baselineRows, ids.length);
      const candidateMetrics = couponSelectionMetricsForRows(candidateBlockRows, ids.length);
      const baselineBrier = baselineMetrics.overall.brier_score;
      const candidateBrier = candidateMetrics.overall.brier_score;
      return {
        paired_fixtures: ids.length,
        baseline_metrics: baselineMetrics,
        metrics: candidateMetrics,
        hit_rate_change_percentage_points: delta(
          baselineMetrics.overall.hit_rate_percent,
          candidateMetrics.overall.hit_rate_percent,
        ),
        brier_improvement: baselineBrier == null || candidateBrier == null
          ? null
          : Math.round((baselineBrier - candidateBrier) * 1000) / 1000,
        coverage_change_percentage_points: delta(
          baselineMetrics.overall.coverage_percent,
          candidateMetrics.overall.coverage_percent,
        ),
      };
    };
    const development = metricsForBlock("development");
    const validation = metricsForBlock("validation");
    const holdout = metricsForBlock("holdout");
    return {
      model_id: modelId,
      label,
      options: modelOptions,
      paired_fixtures: development.paired_fixtures,
      baseline_metrics: development.baseline_metrics,
      metrics: development.metrics,
      overall_hit_rate_change_percentage_points: development.hit_rate_change_percentage_points,
      overall_brier_improvement: development.brier_improvement,
      overall_coverage_change_percentage_points: development.coverage_change_percentage_points,
      validation_paired_fixtures: validation.paired_fixtures,
      validation_baseline_metrics: validation.baseline_metrics,
      validation_metrics: validation.metrics,
      validation_hit_rate_change_percentage_points: validation.hit_rate_change_percentage_points,
      validation_brier_improvement: validation.brier_improvement,
      holdout_paired_fixtures: holdout.paired_fixtures,
      holdout_baseline_metrics: holdout.baseline_metrics,
      holdout_metrics: holdout.metrics,
      holdout_hit_rate_change_percentage_points: holdout.hit_rate_change_percentage_points,
      holdout_brier_improvement: holdout.brier_improvement,
    };
  };
  const couponEnhancementCandidates: CouponModelEnhancementCandidate[] = [
    ...dixonColesRhos.map((rho) => buildCouponEnhancementCandidate(
      "dixon_coles_recency_730d_rho_" + rho.toFixed(2),
      "Poisson 730 dni + Dixon–Coles rho " + rho.toFixed(2),
      {recency_half_life_days: 730, venue_shrinkage_matches: 4, dixon_coles_rho: rho},
      couponDixonColesRows.get(rho) ?? [],
    )),
    ...probabilityTemperatures.map((temperature) => buildCouponEnhancementCandidate(
      "temperature_recency_730d_" + temperature,
      "Poisson 730 dni + kalibracja T=" + temperature,
      {recency_half_life_days: 730, venue_shrinkage_matches: 4, probability_temperature: temperature},
      couponCalibrationRows.get(temperature) ?? [],
    )),
    ...xgBlendWeights.map((weight) => buildCouponEnhancementCandidate(
      "xg_recency_730d_weight_" + weight,
      "Poisson 730 dni + xG " + Math.round(weight * 100) + "%",
      {recency_half_life_days: 730, venue_shrinkage_matches: 4, xg_blend_weight: weight},
      xgBlendRows.get(weight) ?? [],
    )),
    ...(options.includeElo ? eloBlendWeights.map((weight) => buildCouponEnhancementCandidate(
      "elo_recency_730d_weight_" + weight,
      "Poisson 730 dni + Elo " + Math.round(weight * 100) + "%",
      {recency_half_life_days: 730, venue_shrinkage_matches: 4, elo_blend_weight: weight},
      couponEloBlendRows.get(weight) ?? [],
    )) : []),
  ];
  const couponModelEnhancementComparison: CouponModelEnhancementComparison = {
    baseline_model_id: "poisson_recency_730d",
    baseline_label: "Poisson ze świeżością · 730 dni (model live)",
    paired_fixtures: liveCouponBaselineByFixture.size,
    baseline: couponSelectionMetricsForRows([...liveCouponBaselineByFixture.values()], liveCouponBaselineByFixture.size),
    candidates: couponEnhancementCandidates,
    xg_eligible_targets: xgEligibleTargets,
    methodology: "Chronologiczny podział identycznych targetów: pierwsze 60% development (wybór kandydatów), kolejne 20% validation, ostatnie 20% końcowy holdout. Każdy blok raportuje osobno baseline i kandydata, na tych samych meczach. W każdym meczu wybieramy najwyższy typ P > 65%, maksymalnie jeden typ na mecz; bez historycznych kursów nie mierzymy EV ani ROI.",
  };

  const calibrationCandidates = probabilityTemperatures.map((temperature) => {
    const candidateByFixture = new Map((calibrationRows.get(temperature) ?? []).map((row) => [row.fixture_id, row]));
    const pairedBaselineRows: ScoredPrediction[] = [];
    const pairedCandidateRows: ScoredPrediction[] = [];
    for (const target of targets) {
      const baseline = eightyByFixture.get(target.fixture_id);
      const candidate = candidateByFixture.get(target.fixture_id);
      if (!baseline || !candidate) continue;
      pairedBaselineRows.push(baseline);
      pairedCandidateRows.push(candidate);
    }
    const baselineMetrics = metricsFor(pairedBaselineRows, pairedBaselineRows.length);
    const candidateMetrics = metricsFor(pairedCandidateRows, pairedCandidateRows.length);
    return {
      temperature,
      paired_fixtures: pairedCandidateRows.length,
      metrics: candidateMetrics,
      accuracy_change_percentage_points: delta(baselineMetrics.accuracy_percent, candidateMetrics.accuracy_percent),
      brier_improvement: delta(candidateMetrics.brier_score, baselineMetrics.brier_score),
      log_loss_improvement: delta(candidateMetrics.log_loss, baselineMetrics.log_loss),
      calibration_error_improvement: delta(candidateMetrics.calibration_error, baselineMetrics.calibration_error),
    };
  });
  const dixonColesBaselineRows: ScoredPrediction[] = [];
  const dixonColesCandidates = dixonColesRhos.map((rho) => {
    const candidateByFixture = new Map((dixonColesRows.get(rho) ?? []).map((row) => [row.fixture_id, row]));
    const pairedBaselineRows: ScoredPrediction[] = [];
    const pairedCandidateRows: ScoredPrediction[] = [];
    for (const target of targets) {
      const baseline = eightyByFixture.get(target.fixture_id);
      const candidate = candidateByFixture.get(target.fixture_id);
      if (!baseline || !candidate) continue;
      pairedBaselineRows.push(baseline);
      pairedCandidateRows.push(candidate);
    }
    dixonColesBaselineRows.push(...pairedBaselineRows);
    const baselineMetrics = metricsFor(pairedBaselineRows, pairedBaselineRows.length);
    const candidateMetrics = metricsFor(pairedCandidateRows, pairedCandidateRows.length);
    return {
      rho,
      paired_fixtures: pairedCandidateRows.length,
      metrics: candidateMetrics,
      accuracy_change_percentage_points: delta(baselineMetrics.accuracy_percent, candidateMetrics.accuracy_percent),
      brier_improvement: delta(candidateMetrics.brier_score, baselineMetrics.brier_score),
      log_loss_improvement: delta(candidateMetrics.log_loss, baselineMetrics.log_loss),
      calibration_error_improvement: delta(candidateMetrics.calibration_error, baselineMetrics.calibration_error),
    };
  });
  const dixonColesBaselineByFixture = new Map<number, ScoredPrediction>();
  for (const row of dixonColesBaselineRows) dixonColesBaselineByFixture.set(row.fixture_id, row);
  const dixonColesBaselineMetrics = metricsFor([...dixonColesBaselineByFixture.values()], dixonColesBaselineByFixture.size);
  const eloBlendCandidates = options.includeElo
    ? eloBlendWeights.map((weight) => {
        const candidateByFixture = new Map((eloBlendRows.get(weight) ?? []).map((row) => [row.fixture_id, row]));
        const pairedBaselineRows: ScoredPrediction[] = [];
        const pairedCandidateRows: ScoredPrediction[] = [];
        for (const target of targets) {
          const baseline = eightyByFixture.get(target.fixture_id);
          const candidate = candidateByFixture.get(target.fixture_id);
          if (!baseline || !candidate) continue;
          pairedBaselineRows.push(baseline);
          pairedCandidateRows.push(candidate);
        }
        const baselineMetrics = metricsFor(pairedBaselineRows, pairedBaselineRows.length);
        const candidateMetrics = metricsFor(pairedCandidateRows, pairedCandidateRows.length);
        return {
          blend_weight: weight,
          paired_fixtures: pairedCandidateRows.length,
          metrics: candidateMetrics,
          accuracy_change_percentage_points: delta(baselineMetrics.accuracy_percent, candidateMetrics.accuracy_percent),
          brier_improvement: delta(candidateMetrics.brier_score, baselineMetrics.brier_score),
          log_loss_improvement: delta(candidateMetrics.log_loss, baselineMetrics.log_loss),
          calibration_error_improvement: delta(candidateMetrics.calibration_error, baselineMetrics.calibration_error),
        };
      })
    : undefined;
  const eloBaselineRows = options.includeElo
    ? [...new Set(eloBlendWeights.flatMap((weight) => (eloBlendRows.get(weight) ?? []).map((row) => row.fixture_id)))]
        .flatMap((fixtureId) => { const row = eightyByFixture.get(fixtureId); return row ? [row] : []; })
    : [];
  const eloBaselineMetrics = metricsFor(eloBaselineRows, eloBaselineRows.length);
  const leagueStrengthCandidates = options.includeLeagueStrength
    ? LEAGUE_STRENGTH_SHRINKAGE_CANDIDATES.map((prior) => {
        const candidateByFixture = new Map((leagueStrengthRows.get(prior) ?? []).map((row) => [row.fixture_id, row]));
        const pairedBaselineRows: ScoredPrediction[] = [];
        const pairedCandidateRows: ScoredPrediction[] = [];
        for (const target of targets) {
          const baseline = eightyByFixture.get(target.fixture_id);
          const candidate = candidateByFixture.get(target.fixture_id);
          if (!baseline || !candidate) continue;
          pairedBaselineRows.push(baseline);
          pairedCandidateRows.push(candidate);
        }
        const baselineMetrics = metricsFor(pairedBaselineRows, pairedBaselineRows.length);
        const candidateMetrics = metricsFor(pairedCandidateRows, pairedCandidateRows.length);
        return {
          venue_shrinkage_matches: prior,
          paired_fixtures: pairedCandidateRows.length,
          metrics: candidateMetrics,
          accuracy_change_percentage_points: delta(baselineMetrics.accuracy_percent, candidateMetrics.accuracy_percent),
          brier_improvement: delta(candidateMetrics.brier_score, baselineMetrics.brier_score),
          log_loss_improvement: delta(candidateMetrics.log_loss, baselineMetrics.log_loss),
          calibration_error_improvement: delta(candidateMetrics.calibration_error, baselineMetrics.calibration_error),
        };
      })
    : undefined;
  const leagueStrengthBaselineIds = new Set(
    options.includeLeagueStrength
      ? LEAGUE_STRENGTH_SHRINKAGE_CANDIDATES.flatMap((prior) =>
          (leagueStrengthRows.get(prior) ?? []).map((row) => row.fixture_id))
      : [],
  );
  const leagueStrengthBaselineRows = [...leagueStrengthBaselineIds].flatMap((fixtureId) => {
    const row = eightyByFixture.get(fixtureId);
    return row ? [row] : [];
  });
  const leagueStrengthBaselineMetrics = metricsFor(leagueStrengthBaselineRows, leagueStrengthBaselineRows.length);

  return {
    target_fixtures: targets.length,
    paired_fixtures: paired10.length,
    history_10: tenMetrics,
    history_80: eightyMetrics,
    archive_matches_used_10: archiveMatchesUsed10,
    archive_matches_used_80: archiveMatchesUsed80,
    accuracy_change_percentage_points: delta(tenMetrics.accuracy_percent, eightyMetrics.accuracy_percent),
    brier_improvement: delta(eightyMetrics.brier_score, tenMetrics.brier_score),
    log_loss_improvement: delta(eightyMetrics.log_loss, tenMetrics.log_loss),
    calibration_error_improvement: delta(eightyMetrics.calibration_error, tenMetrics.calibration_error),
    reliability: paired10.length >= 100 ? "large_sample" : paired10.length >= 30 ? "moderate_sample" : "small_sample",
    recency_weighting_comparison: {
      baseline_equal_weighted_80: recencyBaseline,
      paired_fixtures: paired80.length,
      venue_shrinkage_matches: 4,
      candidates: recencyCandidates,
      methodology: "Chronologiczna próba tych samych targetów i historia do 80 wyników; wagi wykładnicze z połowicznym zanikiem 180/365/730 dni i kurczenie statystyk dom/wyjazd do średniej całej drużyny. To eksperyment, nie zmiana skanera produkcyjnego.",
    },
    coupon_selection_comparison: couponSelectionComparison,
    coupon_calibration_ranking_comparison: couponCalibrationRankingComparison,
    coupon_model_enhancement_comparison: couponModelEnhancementComparison,
    ...(options.includeElo ? {
      elo_blend_comparison: {
        baseline_equal_weighted_80: eloBaselineMetrics,
        eligible_targets: eloEligibleTargets,
        paired_fixtures: eloBaselineRows.length,
        k_factor: 20,
        home_advantage_points: 60,
        minimum_prior_matches_per_team: 3,
        candidates: eloBlendCandidates ?? [],
        methodology: "League-specific chronological Elo is rebuilt separately for each target from all verified European archive results strictly before kickoff. Ratings start at 1500 within each league from the archive start date; K=20 and home advantage=60 Elo points. A target requires at least 3 prior league matches for both teams. The Elo expectation includes half a draw; the model retains the Poisson draw probability and blends only the decisive 1/X versus 2 share at weights 0.10/0.20/0.30. Candidate selection is by development accuracy, Brier tie-break; this remains benchmark-only and is not passed by the live scanner.",
      },
    } : {}),
    ...(options.includeLeagueStrength ? {
      league_strength_comparison: {
        baseline_equal_weighted_80: leagueStrengthBaselineMetrics,
        eligible_targets: leagueStrengthEligibleTargets,
        paired_fixtures: leagueStrengthBaselineRows.length,
        minimum_league_history_matches: MIN_LEAGUE_HISTORY_MATCHES_FOR_BASELINE,
        candidates: leagueStrengthCandidates ?? [],
        methodology: "Każdy target używa wyłącznie zakończonych meczów tego samego league_id przed kickoffem (minimum 20). Średnie gole gospodarzy i gości w lidze wyznaczają referencyjny poziom; siła ataku i obrony drużyny jest liczona względnie do tej średniej, z kurczeniem małych próbek. Porównanie shrinkage priors 4/8/12 do bazowego, równo ważonego Poissona na tych samych targetach. Eksperyment dostępny tylko dla pełnego archiwum league-level i nie włącza się w live scan.",
      },
    } : {}),
    probability_calibration_comparison: {
      baseline_equal_weighted_80: recencyBaseline,
      paired_fixtures: paired80.length,
      candidates: calibrationCandidates,
      methodology: "Temperature scalar T applied only to the 1X2 class probabilities after the Poisson score matrix; T>1 softens and T<1 sharpens. Double Chance is recomputed from calibrated 1X2; goal markets are unchanged. Compare fixed candidate grid on the same chronological targets; select on development only and evaluate later periods untouched. This remains a test-only experiment.",
    },
    dixon_coles_comparison: {
      baseline_independent_poisson_80: recencyBaseline,
      paired_fixtures: dixonColesBaselineMetrics.predictions,
      candidates: dixonColesCandidates,
      methodology: "Kontrolowane porównanie niezależnego Poissona z korektą niskich wyników Dixon-Coles dla rho -0.03/-0.06/-0.09/-0.12, na tych samych targetach i tej samej historii do 80 meczów. Parametry rho są stałymi wariantami czułości, nie zostały dopasowane na próbie testowej; eksperyment nie zmienia skanera produkcyjnego.",
    },
    methodology: "Porównanie 10 vs maksymalnie 80 ostatnich ukończonych meczów od 2025-01-01 na tych samych targetach, z odcięciem historii na kickoffie, zgodnością kraju i tym samym modelem Poissona. Syntetyczne publiczne dane archiwalne; nie historia konta i nie test ROI.",
  };
}

function parseTarget(value: Record<string, unknown>): EuropeanArchiveBacktestTarget | null {
  const fixtureId = safeInteger(value["fixture_id"]);
  const leagueId = safeInteger(value["league_id"]);
  const competition = safeText(value["competition"]);
  const country = safeText(value["country"]);
  const kickoffAt = safeText(value["kickoff_at"]);
  const homeTeam = safeText(value["home_team"]);
  const awayTeam = safeText(value["away_team"]);
  const homeScore = safeInteger(value["fulltime_home"]);
  const awayScore = safeInteger(value["fulltime_away"]);
  if (fixtureId == null || fixtureId === 0 || leagueId == null || leagueId === 0 ||
      !competition || !country || !kickoffAt || !Number.isFinite(Date.parse(kickoffAt)) ||
      !homeTeam || !awayTeam || homeTeam === awayTeam ||
      homeScore == null || homeScore < 0 || awayScore == null || awayScore < 0) return null;
  return {
    fixture_id: fixtureId,
    league_id: leagueId,
    competition,
    country,
    kickoff_at: new Date(kickoffAt).toISOString(),
    home_team: homeTeam,
    away_team: awayTeam,
    home_score: homeScore,
    away_score: awayScore,
  };
}

function normalizeCountry(value: string): string {
  return value.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function archiveCandidatesByTarget(
  values: Array<Record<string, unknown>>,
  targets: EuropeanArchiveBacktestTarget[],
): Map<number, HistoricalMatchRow[]> {
  const candidates: HistoricalMatchRow[] = [];
  const seenCandidateIds = new Set<number>();
  for (const value of values) {
    const fixtureId = safeInteger(value["fixture_id"]);
    const homeTeam = safeText(value["home_team"]);
    const awayTeam = safeText(value["away_team"]);
    const competition = safeText(value["competition"]);
    const country = safeText(value["country"]);
    const kickoffAt = safeText(value["kickoff_at"]);
    const status = String(value["status_short"] ?? "").trim().toUpperCase();
    const homeScore = safeInteger(value["fulltime_home"]);
    const awayScore = safeInteger(value["fulltime_away"]);
    if (fixtureId == null || seenCandidateIds.has(fixtureId) ||
        !homeTeam || !awayTeam || homeTeam === awayTeam || !competition || !country ||
        !kickoffAt || !Number.isFinite(Date.parse(kickoffAt)) ||
        !["FT", "AET", "PEN"].includes(status) ||
        homeScore == null || homeScore < 0 || awayScore == null || awayScore < 0) continue;
    seenCandidateIds.add(fixtureId);
    candidates.push({
      id: "EUROPEAN_ARCHIVE:" + fixtureId,
      home_team: homeTeam,
      away_team: awayTeam,
      competition,
      country,
      kickoff_at: new Date(kickoffAt).toISOString(),
      home_score: homeScore,
      away_score: awayScore,
      home_expected_goals: safeExpectedGoals(value["home_expected_goals"]),
      away_expected_goals: safeExpectedGoals(value["away_expected_goals"]),
      league_id: safeInteger(value["league_id"]),
      source_type: "EUROPEAN_ARCHIVE",
    });
  }

  candidates.sort((left, right) =>
    Date.parse(right.kickoff_at ?? "") - Date.parse(left.kickoff_at ?? "") ||
    String(left.id).localeCompare(String(right.id)));

  const result = new Map<number, HistoricalMatchRow[]>();
  const lowerBound = Date.parse(EUROPEAN_ARCHIVE_HISTORY_START_AT);
  for (const target of targets) {
    const cutoff = Date.parse(target.kickoff_at);
    const expectedCountry = normalizeCountry(target.country);
    const selected: HistoricalMatchRow[] = [];
    const selectedIds = new Set<string>();
    let homeAppearances = 0;
    let awayAppearances = 0;

    for (const row of candidates) {
      const kickoff = Date.parse(String(row.kickoff_at ?? ""));
      if (!Number.isFinite(cutoff) || !Number.isFinite(kickoff) ||
          kickoff < lowerBound || kickoff >= cutoff ||
          normalizeCountry(row.country ?? "") !== expectedCountry) continue;

      const isHomeTeam = teamNamesMatch(row.home_team, target.home_team) ||
        teamNamesMatch(row.away_team, target.home_team);
      const isAwayTeam = teamNamesMatch(row.home_team, target.away_team) ||
        teamNamesMatch(row.away_team, target.away_team);
      if (!isHomeTeam && !isAwayTeam) continue;
      const countForHome = isHomeTeam && homeAppearances < MAX_ARCHIVE_MATCHES_PER_TEAM;
      const countForAway = isAwayTeam && awayAppearances < MAX_ARCHIVE_MATCHES_PER_TEAM;
      if (!countForHome && !countForAway) continue;

      const rowId = String(row.id);
      if (!selectedIds.has(rowId)) {
        selected.push(row);
        selectedIds.add(rowId);
      }
      if (countForHome) homeAppearances += 1;
      if (countForAway) awayAppearances += 1;
      if (homeAppearances >= MAX_ARCHIVE_MATCHES_PER_TEAM &&
          awayAppearances >= MAX_ARCHIVE_MATCHES_PER_TEAM) break;
    }
    result.set(target.fixture_id, selected);
  }
  return result;
}

function eligibleArchiveHistoryForTarget(
  target: EuropeanArchiveBacktestTarget,
  rows: HistoricalMatchRow[],
): HistoricalMatchRow[] {
  const cutoff = Date.parse(target.kickoff_at);
  if (!Number.isFinite(cutoff)) return [];
  const lowerBound = Date.parse(EUROPEAN_ARCHIVE_HISTORY_START_AT);
  const expectedCountry = normalizeCountry(target.country);
  const seen = new Set<string>();
  const eligible: HistoricalMatchRow[] = [];
  for (const row of rows) {
    if (row.source_type !== "EUROPEAN_ARCHIVE" || !row.id ||
        row.home_score == null || row.away_score == null ||
        !Number.isSafeInteger(row.home_score) || !Number.isSafeInteger(row.away_score) ||
        row.home_score < 0 || row.away_score < 0 ||
        !row.home_team || !row.away_team) continue;
    const kickoff = Date.parse(String(row.kickoff_at ?? ""));
    if (!Number.isFinite(kickoff) || kickoff >= cutoff || kickoff < lowerBound) continue;
    if (!row.country || normalizeCountry(row.country) !== expectedCountry) continue;
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    eligible.push(row);
  }
  return eligible;
}

/**
 * Build a deterministic synthetic baseline from at most four prior public
 * archive matches per target team. Relabelling happens in memory only; no
 * database rows or user data are written.
 */
export function buildSyntheticLimitedArchiveBaseline(
  targets: EuropeanArchiveBacktestTarget[],
  archiveHistory: Map<number, HistoricalMatchRow[]>,
  matchesPerTeam = 4,
): Map<number, HistoricalMatchRow[]> {
  const limit = Number.isSafeInteger(matchesPerTeam) ? Math.max(1, Math.min(10, matchesPerTeam)) : 4;
  const result = new Map<number, HistoricalMatchRow[]>();

  for (const target of targets) {
    const rows = eligibleArchiveHistoryForTarget(target, archiveHistory.get(target.fixture_id) ?? [])
      .sort((left, right) => Date.parse(right.kickoff_at ?? "") - Date.parse(left.kickoff_at ?? ""));
    const selected: HistoricalMatchRow[] = [];
    let homeAppearances = 0;
    let awayAppearances = 0;

    for (const row of rows) {
      const hasHome = teamNamesMatch(row.home_team, target.home_team) ||
        teamNamesMatch(row.away_team, target.home_team);
      const hasAway = teamNamesMatch(row.home_team, target.away_team) ||
        teamNamesMatch(row.away_team, target.away_team);
      if (!hasHome && !hasAway) continue;
      // A head-to-head counts for both teams. Never exceed either team's cap.
      if ((hasHome && homeAppearances >= limit) || (hasAway && awayAppearances >= limit)) continue;

      selected.push({ ...row, source_type: "OWNER_VERIFIED" });
      if (hasHome) homeAppearances += 1;
      if (hasAway) awayAppearances += 1;
      if (homeAppearances >= limit && awayAppearances >= limit) break;
    }

    result.set(target.fixture_id, selected);
  }

  return result;
}

export function evaluateChronologicalEuropeanArchiveBacktest(args: {
  targets: EuropeanArchiveBacktestTarget[];
  ownerHistory: HistoricalMatchRow[];
  archiveHistory: Map<number, HistoricalMatchRow[]>;
  baselineHistoryByTarget?: Map<number, HistoricalMatchRow[]> | undefined;
  baselineMode?: "owner_verified" | "synthetic_limited_archive";
  archiveFixturesAvailable?: number;
  archiveResultsAvailable?: number;
  generatedAt?: string;
  modelOptions?: PoissonModelOptions;
  ownerHistoryPredictionsAvailable?: number;
  ownerHistoryMinimumPredictionsRequired?: number;
}): EuropeanArchiveBacktestResponse {
  const generatedAt = args.generatedAt ? new Date(args.generatedAt) : new Date();
  const historyStartAt = Date.parse(EUROPEAN_ARCHIVE_HISTORY_START_AT);
  const historyLookbackDays = Number.isFinite(historyStartAt)
    ? Math.max(0, Math.ceil((generatedAt.getTime() - historyStartAt) / (24 * 60 * 60 * 1000)))
    : 0;
  const targets = [...args.targets].sort((a, b) =>
    Date.parse(a.kickoff_at) - Date.parse(b.kickoff_at) || a.fixture_id - b.fixture_id);
  const baselineRows: ScoredPrediction[] = [];
  const archiveRows: ScoredPrediction[] = [];
  let targetsWithArchiveHistory = 0;
  let archiveHistoryLinks = 0;
  let archiveHistoryMatchesUsed = 0;

  for (const target of targets) {
    const targetArchive = eligibleArchiveHistoryForTarget(
      target,
      args.archiveHistory.get(target.fixture_id) ?? [],
    );
    if (targetArchive.length) targetsWithArchiveHistory += 1;
    archiveHistoryLinks += targetArchive.length;
    const baselineHistory = args.baselineHistoryByTarget?.get(target.fixture_id) ?? args.ownerHistory;
    const baseline = scorePrediction(
      target.fixture_id,
      target,
      baselineHistory,
      EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
      args.modelOptions,
    );
    if (baseline) baselineRows.push(baseline);

    const merged = mergeEuropeanArchiveHistory(args.ownerHistory, targetArchive);
    const augmented = scorePrediction(
      target.fixture_id,
      target,
      merged.rows,
      EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
      args.modelOptions,
    );
    if (augmented) {
      archiveRows.push(augmented);
      archiveHistoryMatchesUsed += augmented.archive_matches_used;
    }
  }

  const baselineByFixture = new Map(baselineRows.map((row) => [row.fixture_id, row]));
  const archiveByFixture = new Map(archiveRows.map((row) => [row.fixture_id, row]));
  const pairedBaseline: ScoredPrediction[] = [];
  const pairedArchive: ScoredPrediction[] = [];
  for (const target of targets) {
    const baseline = baselineByFixture.get(target.fixture_id);
    const augmented = archiveByFixture.get(target.fixture_id);
    if (!baseline || !augmented) continue;
    pairedBaseline.push(baseline);
    pairedArchive.push(augmented);
  }

  const baselineMetrics = metricsFor(baselineRows, targets.length);
  const archiveMetrics = metricsFor(archiveRows, targets.length);
  const pairedBaselineMetrics = metricsFor(pairedBaseline, pairedBaseline.length);
  const pairedArchiveMetrics = metricsFor(pairedArchive, pairedArchive.length);
  const enoughTargets = targets.length >= 30;
  const hasPairedPredictions = pairedBaseline.length > 0;
  const notes = [
    "Test walk-forward: mecze są oceniane chronologicznie, a historia każdego meczu jest odcinana na jego godzinie rozpoczęcia.",
    "Cele testowe pochodzą ze wszystkich dostępnych zakończonych meczów od 2025-01-01, maksymalnie 8 spotkań na ligę i sezon, do 200 łącznie.",
    args.baselineMode === "synthetic_limited_archive"
      ? "Wersja bazowa to kontrolowana symulacja: do czterech wcześniejszych publicznych wyników na drużynę; wariant rozszerzony dodaje pozostałą historię wspólnego archiwum."
      : "Wersja bazowa używa wyłącznie zweryfikowanej historii właściciela; druga wersja dodaje wspólne archiwum i usuwa duplikaty.",
    "Obie wersje stosują minimum 4 wcześniejsze mecze na drużynę, dane od 2025-01-01, limit do 80 meczów na drużynę i ten sam wzór Poissona.",
    args.modelOptions?.recency_half_life_days === 730
      ? "Porównanie używa tej samej konfiguracji Poissona co skaner produkcyjny Moneyball: ważenie wykładnicze historii z okresem półtrwania 730 dni."
      : "Porównanie używa domyślnych, równych wag historii; nie jest to konfiguracja produkcyjnego skanera, jeśli przekazano inną wagę świeżości.",
    "Brier, log loss i błąd kalibracji są lepsze, gdy są niższe. Dokładność jest lepsza, gdy jest wyższa.",
    "To test prawdopodobieństw 1X2. Bez historycznych kursów nie wyliczamy ROI ani rentowności EV.",
  ];
  if (args.baselineMode === "synthetic_limited_archive") {
    notes.push("To symulacja ograniczonej historii na publicznym archiwum, a nie historia konta użytkownika ani dowód rentowności. Nie zapisuje danych i nie zmienia działania prognoz.");
  }
  if (args.ownerHistoryPredictionsAvailable != null &&
      args.ownerHistoryMinimumPredictionsRequired != null) {
    notes.push(
      "Zweryfikowana historia konta pozwalała wygenerować " +
      args.ownerHistoryPredictionsAvailable + "/" + targets.length +
      " prognoz bazowych; minimum wymagane do porównania historii konta: " +
      args.ownerHistoryMinimumPredictionsRequired + ".",
    );
  }
  if (!enoughTargets) notes.push("Próba zawiera mniej niż 30 meczów; wyniki są orientacyjne i nie uzasadniają jeszcze zmiany progów.");
  if (!hasPairedPredictions) notes.push("Brak wspólnych meczów, dla których obie wersje miały wystarczającą historię. Bez parowanej próby nie można uczciwie ocenić wpływu archiwum.");
  if ((args.archiveFixturesAvailable ?? 0) === 0 || (args.archiveResultsAvailable ?? 0) === 0) {
    notes.push("Wspólne archiwum nie zawiera jeszcze kompletnych wyników. Najpierw trzeba dokończyć import archiwum.");
  } else if (archiveHistoryLinks === 0) {
    notes.push("W próbie nie znaleziono wcześniejszych meczów archiwalnych dla badanych drużyn. Sprawdź zakres i pokrycie importu.");
  } else if (archiveHistoryMatchesUsed === 0) {
    notes.push("Odczytano kandydatów z archiwum, ale po kontroli kraju, nazw, dat i duplikatów żadna próbka archiwalna od 2025-01-01 nie weszła do historii modelu.");
  }

  const status = targets.length > 0 && archiveHistoryLinks > 0 && archiveHistoryMatchesUsed > 0
    ? "completed"
    : "insufficient_data";
  const delta = (left: number | null, right: number | null): number | null =>
    left == null || right == null ? null : Math.round((right - left) * 1000) / 1000;

  return {
    status,
    generated_at: generatedAt.toISOString(),
    window_days: historyLookbackDays,
    window_start_date: EUROPEAN_ARCHIVE_BACKTEST_START_DATE,
    history_start_date: EUROPEAN_ARCHIVE_HISTORY_START_DATE,
    history_lookback_days: historyLookbackDays,
    archive_fixtures_available: args.archiveFixturesAvailable ?? 0,
    archive_results_available: args.archiveResultsAvailable ?? 0,
    target_fixtures: targets.length,
    targets_with_archive_history: targetsWithArchiveHistory,
    archive_history_links: archiveHistoryLinks,
    archive_history_matches_used: archiveHistoryMatchesUsed,
    baseline: baselineMetrics,
    with_archive: archiveMetrics,
    paired: {
      fixtures: pairedBaseline.length,
      baseline: pairedBaselineMetrics,
      with_archive: pairedArchiveMetrics,
      accuracy_change_percentage_points: delta(pairedBaselineMetrics.accuracy_percent, pairedArchiveMetrics.accuracy_percent),
      brier_improvement: delta(pairedArchiveMetrics.brier_score, pairedBaselineMetrics.brier_score),
      log_loss_improvement: delta(pairedArchiveMetrics.log_loss, pairedBaselineMetrics.log_loss),
      calibration_error_improvement: delta(pairedArchiveMetrics.calibration_error, pairedBaselineMetrics.calibration_error),
    },
    reliability: pairedBaseline.length >= 100 ? "large_sample" : pairedBaseline.length >= 30 ? "moderate_sample" : "small_sample",
    baseline_mode: args.baselineMode ?? "owner_verified",
    owner_history_predictions_available: args.ownerHistoryPredictionsAvailable ?? 0,
    owner_history_minimum_predictions_required: args.ownerHistoryMinimumPredictionsRequired ?? 0,
    notes,
  };
}

const EUROPEAN_ARCHIVE_BACKTEST_SNAPSHOT_MAX_ROWS = 20000;

/**
 * Read one bounded, indexed country snapshot for the full chronological test.
 * Team matching and each target's strict kickoff cutoff are applied in memory.
 * This avoids repeating JSON/token scans and window functions for every target.
 */
function backtestArchiveSnapshotSql(countryCount: number): string {
  const countryPlaceholders = Array.from({ length: countryCount }, () => "?").join(",");
  return (
    "SELECT f.fixture_id,f.league_id,f.season,ls.league_name AS competition,ls.country," +
      "f.kickoff_at,f.status_short,f.home_team,f.away_team,f.fulltime_home,f.fulltime_away," +
      "xg.home_expected_goals,xg.away_expected_goals " +
    "FROM mb_european_archive_seasons ls INDEXED BY mb_european_archive_seasons_country_league_idx " +
    "CROSS JOIN mb_european_archive_fixtures f INDEXED BY mb_european_archive_fixtures_league_season_idx " +
    "LEFT JOIN mb_european_archive_fixture_stats xg ON xg.fixture_id=f.fixture_id AND xg.status='available' " +
      "AND xg.home_expected_goals IS NOT NULL AND xg.away_expected_goals IS NOT NULL " +
    "WHERE ls.season>=2024 AND ls.country IN (" + countryPlaceholders + ") " +
      "AND f.league_id=ls.league_id AND f.season=ls.season " +
      "AND f.kickoff_at>=? AND f.kickoff_at<? " +
      "AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN') " +
      "AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL " +
    "ORDER BY f.kickoff_at DESC,f.fixture_id DESC LIMIT " + EUROPEAN_ARCHIVE_BACKTEST_SNAPSHOT_MAX_ROWS
  );
}

async function readArchiveCandidateSnapshot(
  db: D1DatabaseBinding,
  targets: EuropeanArchiveBacktestTarget[],
): Promise<Map<number, HistoricalMatchRow[]>> {
  const countriesByKey = new Map<string, string>();
  for (const target of targets) {
    const country = safeText(target.country);
    if (country) countriesByKey.set(country.toLocaleLowerCase(), country);
  }
  const countries = [...countriesByKey.values()];
  if (!countries.length) return new Map(targets.map((target) => [target.fixture_id, []]));

  const latestKickoff = targets.reduce((latest, target) =>
    Math.max(latest, Date.parse(target.kickoff_at)), Number.NEGATIVE_INFINITY);
  if (!Number.isFinite(latestKickoff)) return new Map(targets.map((target) => [target.fixture_id, []]));

  const result = await db.prepare(backtestArchiveSnapshotSql(countries.length))
    .bind(...countries, EUROPEAN_ARCHIVE_HISTORY_START_AT, new Date(latestKickoff).toISOString())
    .all<Record<string, unknown>>();
  const rows = result.results ?? [];
  if (rows.length >= EUROPEAN_ARCHIVE_BACKTEST_SNAPSHOT_MAX_ROWS) {
    throw new Error(
      "EUROPEAN_ARCHIVE_BACKTEST_SNAPSHOT_LIMIT_REACHED:" +
      EUROPEAN_ARCHIVE_BACKTEST_SNAPSHOT_MAX_ROWS,
    );
  }
  return archiveCandidatesByTarget(rows, targets);
}

export async function runD1EuropeanArchiveBacktest(
  db: D1DatabaseBinding,
  ownerId: string,
  now = new Date(),
  options: {
    baselineMode?: "owner_verified" | "synthetic_limited_archive";
    includeHistoryDepth?: boolean;
  } = {},
): Promise<EuropeanArchiveBacktestResponse> {
  const generatedAt = now.toISOString();
  const historyStartAt = Date.parse(EUROPEAN_ARCHIVE_HISTORY_START_AT);
  const historyLookbackDays = Number.isFinite(historyStartAt)
    ? Math.max(0, Math.ceil((now.getTime() - historyStartAt) / (24 * 60 * 60 * 1000)))
    : 0;
  const windowStart = EUROPEAN_ARCHIVE_HISTORY_START_AT;
  const windowEnd = generatedAt;
  // Keep the setup reads sequential: D1 serializes work per database, and
  // a sequential path avoids competing reads while preserving a precise stage
  // label for the first failing query.
  const archiveCounts = await runD1BacktestStage("archive_counts", () => db.prepare(
    "SELECT COUNT(*) AS fixtures_count," +
    "SUM(CASE WHEN fulltime_home IS NOT NULL AND fulltime_away IS NOT NULL AND UPPER(TRIM(status_short)) IN ('FT','AET','PEN') THEN 1 ELSE 0 END) AS results_count " +
    "FROM mb_european_archive_fixtures",
  ).first<Record<string, unknown>>());
  const targetsResult = await runD1BacktestStage("target_fixtures", () => db.prepare(
    "WITH eligible AS (" +
      "SELECT f.fixture_id,f.league_id,f.season,ls.league_name AS competition,ls.country,f.kickoff_at," +
      "f.home_team,f.away_team,f.fulltime_home,f.fulltime_away " +
      "FROM mb_european_archive_fixtures f " +
      "INNER JOIN mb_european_archive_seasons ls ON ls.league_id=f.league_id AND ls.season=f.season " +
      "WHERE f.season>=2024 AND f.kickoff_at>=? AND f.kickoff_at<? " +
      "AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN') " +
      "AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL" +
    "), ranked AS (" +
      "SELECT *,ROW_NUMBER() OVER (PARTITION BY league_id,season ORDER BY kickoff_at DESC,fixture_id DESC) AS league_rank FROM eligible" +
    ") " +
    "SELECT fixture_id,league_id,competition,country,kickoff_at,home_team,away_team,fulltime_home,fulltime_away " +
    "FROM ranked WHERE league_rank<=" + EUROPEAN_ARCHIVE_BACKTEST_MAX_FIXTURES_PER_LEAGUE_SEASON + " " +
    "ORDER BY kickoff_at DESC,fixture_id DESC LIMIT " + EUROPEAN_ARCHIVE_BACKTEST_MAX_TARGET_FIXTURES,
  ).bind(windowStart, windowEnd).all<Record<string, unknown>>());
  const ownerHistoryResult = options.baselineMode === "synthetic_limited_archive"
    ? { results: [] as Record<string, unknown>[] }
    : await runD1BacktestStage("owner_history", () => db.prepare(
      "SELECT m.id,m.home_team,m.away_team,m.competition,m.country," +
      "COALESCE(r.finished_at,m.kickoff_at) AS kickoff_at,r.home_score,r.away_score " +
      "FROM match_results r " +
      "INNER JOIN matches m ON m.id=r.match_id AND m.owner_id=r.owner_id " +
      "WHERE r.owner_id=? AND COALESCE(r.finished_at,m.kickoff_at)>=? AND r.verified=1 AND r.home_score IS NOT NULL AND r.away_score IS NOT NULL " +
      "ORDER BY COALESCE(r.finished_at,m.kickoff_at) DESC LIMIT 5000",
    ).bind(ownerId, EUROPEAN_ARCHIVE_HISTORY_START_AT).all<Record<string, unknown>>());

  const targets = (targetsResult.results ?? [])
    .map(parseTarget)
    .filter((target): target is EuropeanArchiveBacktestTarget => target !== null)
    .sort((a, b) => Date.parse(a.kickoff_at) - Date.parse(b.kickoff_at) || a.fixture_id - b.fixture_id);
  const ownerHistory: HistoricalMatchRow[] = (ownerHistoryResult.results ?? [])
    .map((value) => ({
      id: String(value["id"] ?? ""),
      home_team: String(value["home_team"] ?? ""),
      away_team: String(value["away_team"] ?? ""),
      competition: safeText(value["competition"]),
      country: safeText(value["country"]),
      kickoff_at: safeText(value["kickoff_at"]),
      home_score: safeInteger(value["home_score"]),
      away_score: safeInteger(value["away_score"]),
      source_type: "OWNER_VERIFIED" as const,
    }))
    .filter((row) => row.id && row.home_team && row.away_team && row.kickoff_at &&
      Number.isFinite(Date.parse(row.kickoff_at)) && row.home_score != null && row.away_score != null);

  const archiveHistory = targets.length
    ? await runD1BacktestStage("archive_history_snapshot", () =>
      readArchiveCandidateSnapshot(db, targets),
    )
    : new Map<number, HistoricalMatchRow[]>();
  const historyReadStrategy: "indexed_candidates" = "indexed_candidates";
  const historyReadFallbackBatches = 0;

  const archiveFixturesAvailable = Number(archiveCounts?.["fixtures_count"] ?? 0);
  const archiveResultsAvailable = Number(archiveCounts?.["results_count"] ?? 0);
  // Decide from actual model eligibility, not raw row count. A few personal
  // results may exist while none of the 200 historical targets has enough
  // country-matched, pre-kickoff team history to produce a forecast.
  const modelOptions: PoissonModelOptions = {recency_half_life_days: 730};
  const ownerHistoryPredictionsAvailable = targets.reduce((count, target) =>
    scorePrediction(
      target.fixture_id,
      target,
      ownerHistory,
      EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,
      modelOptions,
    ) ? count + 1 : count, 0);
  // 30 is the minimum sample used by this report for a moderate-reliability
  // comparison; for smaller target sets, require every target to be eligible.
  const ownerHistoryMinimumPredictionsRequired = Math.min(30, targets.length);
  const baselineMode = options.baselineMode ?? (
    targets.length > 0 &&
    ownerHistoryPredictionsAvailable >= ownerHistoryMinimumPredictionsRequired
      ? "owner_verified"
      : "synthetic_limited_archive"
  );
  const baselineHistoryByTarget = baselineMode === "synthetic_limited_archive"
    ? buildSyntheticLimitedArchiveBaseline(targets, archiveHistory, 4)
    : undefined;
  return runD1BacktestStage("model_evaluation", async () => {
    const response = evaluateChronologicalEuropeanArchiveBacktest({
      targets,
      ownerHistory,
      archiveHistory,
      baselineHistoryByTarget,
      baselineMode,
      modelOptions,
      ownerHistoryPredictionsAvailable,
      ownerHistoryMinimumPredictionsRequired,
      archiveFixturesAvailable: Number.isFinite(archiveFixturesAvailable) ? archiveFixturesAvailable : 0,
      archiveResultsAvailable: Number.isFinite(archiveResultsAvailable) ? archiveResultsAvailable : 0,
      generatedAt,
    });
    if (options.includeHistoryDepth) {
      response.history_depth_comparison = evaluateEuropeanArchiveHistoryDepthBacktest(targets, archiveHistory);
    }
    response.history_read_strategy = historyReadStrategy;
    response.history_read_fallback_batches = historyReadFallbackBatches;
    return response;
  });
}
