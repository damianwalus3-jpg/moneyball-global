import {
  buildCouponMarketCalibrationProfiles,
  calibrateCouponLegProbability,
  hasCouponEligibleEuropeanCalibrationEvidence,
  type CouponMarketCalibrationRow,
} from "./coupon-market-calibration";
import {
  calculateConservativeCouponRanking,
  type ConservativeCouponRanking,
} from "./coupon-candidate-ranking";
import {
  isFreshCouponQuoteForKickoff,
} from "../../supabase/functions/_shared/coupon-quote-freshness";
import type { ProviderOddsQuote } from "../../supabase/functions/_shared/provider-odds-validation";
import { brusselsDayKey } from "./time";

export interface ChronologicalCouponBacktestRow extends CouponMarketCalibrationRow {
  id: string;
  kickoff_at: string;
  forecast_created_at: string;
  settled_at: string;
  competition: string;
  home_team: string;
  away_team: string;
  quote: ProviderOddsQuote & { id: string };
  market_fair_probability_percent?: number | null;
  market_bookmaker_snapshots?: number;
  market_de_margin_method?: "SHIN" | "PROPORTIONAL";
}

export interface ChronologicalBacktestStrategyMetrics {
  available_candidates: number;
  selected_picks: number;
  wins: number;
  hit_rate_percent: number | null;
  average_effective_probability_percent: number | null;
  average_odds: number | null;
  average_expected_value_percent: number | null;
  realized_roi_percent: number | null;
  brier_score: number | null;
  average_calibration_sample: number | null;
  picks_with_market_benchmark_percent: number | null;
}

export interface ChronologicalBacktestPartition {
  date_from: string;
  date_to: string;
  days: number;
  training_rows: number;
  settled_training_rows_available_at_target: number;
  future_training_settlements_excluded: number;
  model_probability: ChronologicalBacktestStrategyMetrics;
  conservative_ev: ChronologicalBacktestStrategyMetrics;
}

export interface ChronologicalCouponBacktestResult {
  status: "COMPLETE" | "INSUFFICIENT_CHRONOLOGICAL_DATES";
  methodology: "CHRONOLOGICAL_60_20_20_WALK_FORWARD_V1";
  source_rows: number;
  eligible_rows: number;
  excluded_rows: number;
  unique_match_days: number;
  split: {
    development_days: number;
    validation_days: number;
    untouched_holdout_days: number;
  };
  policy: {
    minimum_probability_percent: 65;
    minimum_main_odds: 1.4;
    minimum_expected_value_percent: 3;
    maximum_picks_per_day: number;
    minimum_europe_history_per_team: 10;
    minimum_model_coverage_percent: 55;
  };
  partitions: {
    development: ChronologicalBacktestPartition | null;
    validation: ChronologicalBacktestPartition | null;
    untouched_holdout: ChronologicalBacktestPartition | null;
  };
  leakage_controls: {
    random_split: false;
    future_forecasts_excluded: number;
    invalid_or_unsettled_result_rows_excluded: number;
    unverified_rows_excluded: number;
    non_european_or_low_coverage_rows_excluded: number;
    holdout_outcomes_used_for_calibration: false;
  };
}

interface ScoredRow {
  source: ChronologicalCouponBacktestRow;
  date: string;
  probability: number;
  outcome: 0 | 1;
  calibrationSample: number;
  ranking: ConservativeCouponRanking;
}

function safeDate(value: unknown): number {
  return Date.parse(String(value ?? ""));
}

function isValidTrainingOrEvaluationRow(row: ChronologicalCouponBacktestRow): boolean {
  const kickoff = safeDate(row.kickoff_at);
  const created = safeDate(row.forecast_created_at || row.created_at);
  const settled = safeDate(row.settled_at);
  const probability = Number(row.probability);
  const status = String(row.settlement_status ?? "").toLowerCase();
  const outcomeValid = status === "won" || status === "lost";
  const quoteCapturedAt = safeDate(row.quote?.captured_at);
  return Boolean(
    row.id &&
    row.match_id &&
    Number.isFinite(kickoff) &&
    Number.isFinite(created) &&
    created < kickoff &&
    Number.isFinite(settled) &&
    settled >= kickoff &&
    outcomeValid &&
    (row.verified === true || Number(row.verified) === 1) &&
    Number.isFinite(probability) &&
    probability > 65 &&
    probability <= 100 &&
    String(row.source_class ?? "MODEL").toUpperCase() === "MODEL" &&
    hasCouponEligibleEuropeanCalibrationEvidence(row.data_coverage) &&
    row.quote &&
    row.quote.id &&
    Number.isFinite(quoteCapturedAt) &&
    isFreshCouponQuoteForKickoff(row.quote, row.kickoff_at, quoteCapturedAt)
  );
}

function summarizePicks(rows: readonly ScoredRow[], availableCandidates: number): ChronologicalBacktestStrategyMetrics {
  if (!rows.length) {
    return {
      available_candidates: availableCandidates,
      selected_picks: 0,
      wins: 0,
      hit_rate_percent: null,
      average_effective_probability_percent: null,
      average_odds: null,
      average_expected_value_percent: null,
      realized_roi_percent: null,
      brier_score: null,
      average_calibration_sample: null,
      picks_with_market_benchmark_percent: null,
    };
  }
  const wins = rows.reduce((sum, row) => sum + row.outcome, 0);
  const odds = rows.map(row => Number(row.source.quote.odds));
  const stakeReturn = rows.reduce((sum, row) =>
    sum + (row.outcome === 1 ? Number(row.source.quote.odds) : 0), 0,
  );
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    available_candidates: availableCandidates,
    selected_picks: rows.length,
    wins,
    hit_rate_percent: wins / rows.length * 100,
    average_effective_probability_percent: mean(rows.map(row => row.probability)),
    average_odds: mean(odds),
    average_expected_value_percent: mean(rows.map(row => row.ranking.raw_ev_percent)),
    realized_roi_percent: (stakeReturn / rows.length - 1) * 100,
    brier_score: mean(rows.map(row => (row.probability / 100 - row.outcome) ** 2)),
    average_calibration_sample: mean(rows.map(row => row.calibrationSample)),
    picks_with_market_benchmark_percent: mean(rows.map(row =>
      row.ranking.market_bookmaker_snapshots >= 2 ? 100 : 0
    )),
  };
}

function selectDaily(
  rows: readonly ScoredRow[],
  strategy: "MODEL_P" | "CONSERVATIVE_EV",
  maximumPicksPerDay: number,
): ScoredRow[] {
  const byDay = new Map<string, ScoredRow[]>();
  for (const row of rows) {
    const values = byDay.get(row.date) ?? [];
    values.push(row);
    byDay.set(row.date, values);
  }
  const selected: ScoredRow[] = [];
  for (const dayRows of byDay.values()) {
    const bestByFixture = new Map<string, ScoredRow>();
    for (const row of dayRows) {
      const fixture = row.source.match_id;
      const current = bestByFixture.get(fixture);
      const score = strategy === "MODEL_P"
        ? row.probability
        : row.ranking.selection_score;
      const currentScore = current
        ? strategy === "MODEL_P" ? current.probability : current.ranking.selection_score
        : -Infinity;
      if (!current || score > currentScore) bestByFixture.set(fixture, row);
    }
    const ranked = [...bestByFixture.values()].sort((left, right) => {
      if (strategy === "CONSERVATIVE_EV") {
        return right.ranking.selection_score - left.ranking.selection_score ||
          right.probability - left.probability;
      }
      return right.probability - left.probability ||
        right.ranking.raw_ev_percent - left.ranking.raw_ev_percent;
    });
    selected.push(...ranked.slice(0, maximumPicksPerDay));
  }
  return selected;
}

function scorePartition(
  evaluationRows: readonly ChronologicalCouponBacktestRow[],
  trainingRows: readonly ChronologicalCouponBacktestRow[],
  maximumPicksPerDay: number,
): ChronologicalBacktestPartition | null {
  if (!evaluationRows.length) return null;
  const scored: ScoredRow[] = [];
  let trainingRowsAvailable = 0;
  let futureTrainingSettlementsExcluded = 0;
  for (const row of [...evaluationRows].sort((a, b) => safeDate(a.kickoff_at) - safeDate(b.kickoff_at))) {
    const kickoff = safeDate(row.kickoff_at);
    const priorSettled = trainingRows.filter(training =>
      safeDate(training.settled_at) < kickoff &&
      safeDate(training.forecast_created_at || training.created_at) < kickoff
    );
    trainingRowsAvailable += priorSettled.length;
    futureTrainingSettlementsExcluded += trainingRows.filter(training => safeDate(training.settled_at) >= kickoff).length;
    const profiles = buildCouponMarketCalibrationProfiles(
      priorSettled.map(training => ({
        id: training.id,
        match_id: training.match_id,
        market: training.market,
        selection: training.selection,
        probability: training.probability,
        settlement_status: training.settlement_status,
        verified: training.verified,
        created_at: training.forecast_created_at || training.created_at,
        settled_at: training.settled_at,
        source_class: training.source_class ?? "MODEL",
        competition: training.competition,
        data_coverage: training.data_coverage ?? null,
      })),
      kickoff,
    );
    const calibration = calibrateCouponLegProbability(
      Number(row.probability),
      row.market,
      row.selection,
      profiles,
      row.competition,
    );
    const probability = calibration.effective_probability;
    const odds = Number(row.quote.odds);
    const ev = probability / 100 * odds - 1;
    if (probability <= 65 || odds < 1.4 || !Number.isFinite(ev) || ev + Number.EPSILON < 0.03) continue;
    const ranking = calculateConservativeCouponRanking({
      modelProbabilityPercent: probability,
      odds,
      marketBenchmark: row.market_fair_probability_percent == null ? null : {
        match_id: row.match_id,
        market: row.market,
        selection: row.selection,
        fair_probability_percent: row.market_fair_probability_percent,
        bookmaker_snapshots: Number(row.market_bookmaker_snapshots ?? 0),
        bookmaker_names: [],
        de_margin_method: row.market_de_margin_method ?? "PROPORTIONAL",
      },
    });
    scored.push({
      source: row,
      date: brusselsDayKey(row.kickoff_at),
      probability,
      outcome: String(row.settlement_status).toLowerCase() === "won" ? 1 : 0,
      calibrationSample: calibration.calibration_sample,
      ranking,
    });
  }

  const modelPicks = selectDaily(scored, "MODEL_P", maximumPicksPerDay);
  const conservativePicks = selectDaily(scored, "CONSERVATIVE_EV", maximumPicksPerDay);
  const dates = evaluationRows.map(row => brusselsDayKey(row.kickoff_at)).sort();
  const uniqueDates = [...new Set(dates)];
  return {
    date_from: uniqueDates[0] ?? "",
    date_to: uniqueDates[uniqueDates.length - 1] ?? "",
    days: uniqueDates.length,
    training_rows: trainingRows.length,
    settled_training_rows_available_at_target: evaluationRows.length > 0
      ? Math.round(trainingRowsAvailable / evaluationRows.length)
      : 0,
    future_training_settlements_excluded: futureTrainingSettlementsExcluded,
    model_probability: summarizePicks(modelPicks, scored.length),
    conservative_ev: summarizePicks(conservativePicks, scored.length),
  };
}

/**
 * Strict chronological split. The validation period calibrates only on
 * development observations; the untouched holdout calibrates on development
 * plus validation observations. Holdout outcomes never enter their own profile.
 */
export function runChronologicalCouponSelectionBacktest(
  inputRows: readonly ChronologicalCouponBacktestRow[],
  maximumPicksPerDay = 3,
): ChronologicalCouponBacktestResult {
  const validRows: ChronologicalCouponBacktestRow[] = [];
  let futureForecastsExcluded = 0;
  let invalidSettlementRowsExcluded = 0;
  let unverifiedExcluded = 0;
  let lowCoverageExcluded = 0;

  for (const row of inputRows) {
    const kickoff = safeDate(row.kickoff_at);
    const created = safeDate(row.forecast_created_at || row.created_at);
    const settled = safeDate(row.settled_at);
    if (!Number.isFinite(kickoff) || !Number.isFinite(created) || created >= kickoff) {
      futureForecastsExcluded++;
      continue;
    }
    if (!Number.isFinite(settled) || settled < kickoff) {
      invalidSettlementRowsExcluded++;
      continue;
    }
    if (!(row.verified === true || Number(row.verified) === 1)) {
      unverifiedExcluded++;
      continue;
    }
    if (!hasCouponEligibleEuropeanCalibrationEvidence(row.data_coverage)) {
      lowCoverageExcluded++;
      continue;
    }
    if (isValidTrainingOrEvaluationRow(row)) validRows.push(row);
  }

  const dates = [...new Set(validRows.map(row => brusselsDayKey(row.kickoff_at)))].sort();
  const developmentEnd = Math.floor(dates.length * 0.6);
  const validationEnd = Math.floor(dates.length * 0.8);
  const developmentDates = new Set(dates.slice(0, developmentEnd));
  const validationDates = new Set(dates.slice(developmentEnd, validationEnd));
  const holdoutDates = new Set(dates.slice(validationEnd));
  const developmentRows = validRows.filter(row => developmentDates.has(brusselsDayKey(row.kickoff_at)));
  const validationRows = validRows.filter(row => validationDates.has(brusselsDayKey(row.kickoff_at)));
  const holdoutRows = validRows.filter(row => holdoutDates.has(brusselsDayKey(row.kickoff_at)));

  if (dates.length < 5 || !developmentRows.length || !validationRows.length || !holdoutRows.length) {
    return {
      status: "INSUFFICIENT_CHRONOLOGICAL_DATES",
      methodology: "CHRONOLOGICAL_60_20_20_WALK_FORWARD_V1",
      source_rows: inputRows.length,
      eligible_rows: validRows.length,
      excluded_rows: inputRows.length - validRows.length,
      unique_match_days: dates.length,
      split: {
        development_days: developmentDates.size,
        validation_days: validationDates.size,
        untouched_holdout_days: holdoutDates.size,
      },
      policy: {
        minimum_probability_percent: 65,
        minimum_main_odds: 1.4,
        minimum_expected_value_percent: 3,
        maximum_picks_per_day: maximumPicksPerDay,
        minimum_europe_history_per_team: 10,
        minimum_model_coverage_percent: 55,
      },
      partitions: { development: null, validation: null, untouched_holdout: null },
      leakage_controls: {
        random_split: false,
        future_forecasts_excluded: futureForecastsExcluded,
        invalid_or_unsettled_result_rows_excluded: invalidSettlementRowsExcluded,
        unverified_rows_excluded: unverifiedExcluded,
        non_european_or_low_coverage_rows_excluded: lowCoverageExcluded,
        holdout_outcomes_used_for_calibration: false,
      },
    };
  }

  const development = scorePartition(developmentRows, developmentRows, maximumPicksPerDay);
  const validation = scorePartition(validationRows, developmentRows, maximumPicksPerDay);
  const holdout = scorePartition(holdoutRows, [...developmentRows, ...validationRows], maximumPicksPerDay);
  return {
    status: "COMPLETE",
    methodology: "CHRONOLOGICAL_60_20_20_WALK_FORWARD_V1",
    source_rows: inputRows.length,
    eligible_rows: validRows.length,
    excluded_rows: inputRows.length - validRows.length,
    unique_match_days: dates.length,
    split: {
      development_days: developmentDates.size,
      validation_days: validationDates.size,
      untouched_holdout_days: holdoutDates.size,
    },
    policy: {
      minimum_probability_percent: 65,
      minimum_main_odds: 1.4,
      minimum_expected_value_percent: 3,
      maximum_picks_per_day: maximumPicksPerDay,
      minimum_europe_history_per_team: 10,
      minimum_model_coverage_percent: 55,
    },
    partitions: {
      development,
      validation,
      untouched_holdout: holdout,
    },
    leakage_controls: {
      random_split: false,
      future_forecasts_excluded: futureForecastsExcluded,
      invalid_or_unsettled_result_rows_excluded: invalidSettlementRowsExcluded,
      unverified_rows_excluded: unverifiedExcluded,
      non_european_or_low_coverage_rows_excluded: lowCoverageExcluded,
      holdout_outcomes_used_for_calibration: false,
    },
  };
}
