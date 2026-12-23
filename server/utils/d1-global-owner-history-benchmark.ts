import {
  calculatePoissonPicks,
  summarizeTeamForm,
  type HistoricalMatchRow,
} from "./d1-prediction-engine";
import { GLOBAL_BETA_MAX_MATCHES_PER_TEAM } from "./d1-global-beta-analysis";
import { mergeEuropeanArchiveHistory } from "./d1-european-archive-history";
import { isEligibleApiFootballGlobalTargetCompetition } from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";

export const GLOBAL_OWNER_G3_MIN_HISTORY_FIXTURES = 60;
export const GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS = 30;
export const GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS = 730;
export const GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT = 240;

export function buildGlobalOwnerHistoryQuery(
  ownerId: string,
  fromIso = "2024-01-01T00:00:00.000Z",
  toIso = new Date().toISOString(),
  limit = GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
): { sql: string; bindings: Array<string | number> } {
  const safeLimit = Number.isSafeInteger(limit)
    ? Math.max(1, Math.min(GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT, limit))
    : GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT;
  return {
    sql:
      "SELECT m.id,m.country,m.competition,m.home_team,m.away_team,m.kickoff_at,m.gender," +
      "mr.home_score,mr.away_score " +
      "FROM matches m INNER JOIN match_results mr " +
      "ON mr.owner_id=m.owner_id AND mr.match_id=m.id " +
      "WHERE m.owner_id=? AND mr.owner_id=? " +
      "AND m.source='API-Football-Global-History' " +
      "AND mr.source='API-Football-Global-History' AND mr.verified=1 " +
      "AND m.kickoff_at>=? AND m.kickoff_at<? " +
      "ORDER BY m.kickoff_at ASC,m.id ASC LIMIT ?",
    bindings: [ownerId, ownerId, fromIso, toIso, safeLimit],
  };
}

export interface GlobalOwnerHistoryInput extends HistoricalMatchRow {
  gender?: string | null;
}

export interface GlobalOwnerG3Metrics {
  sample: number;
  accuracy_percent: number | null;
  brier_score: number | null;
  log_loss: number | null;
  top_label_ece: number | null;
}

interface ForecastRow {
  actual: "1" | "X" | "2";
  model: [number, number, number];
  baseline: [number, number, number];
}

function normalized(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function isEligibleGlobalOwnerHistoryRow(row: GlobalOwnerHistoryInput): boolean {
  const country = String(row.country ?? "").trim();
  const competition = String(row.competition ?? "").trim();
  const gender = String(row.gender ?? "").trim().toLowerCase();
  const home = String(row.home_team ?? "").trim();
  const away = String(row.away_team ?? "").trim();
  const kickoff = Date.parse(String(row.kickoff_at ?? ""));
  const homeScore = Number(row.home_score);
  const awayScore = Number(row.away_score);
  return Boolean(country && competition && home && away && home !== away) &&
    ["men", "male", "m", "mens", "men senior"].includes(gender) &&
    !isWomensTeam(home + " " + away + " " + competition) &&
    !isExcludedSeniorTeam(home) && !isExcludedSeniorTeam(away) &&
    Number.isFinite(kickoff) &&
    Number.isSafeInteger(homeScore) && homeScore >= 0 &&
    Number.isSafeInteger(awayScore) && awayScore >= 0 &&
    (isEligibleApiFootballGlobalTargetCompetition(country, competition, "League") ||
      isEligibleApiFootballGlobalTargetCompetition(country, competition, "Cup"));
}

function outcome(row: HistoricalMatchRow): "1" | "X" | "2" | null {
  const home = Number(row.home_score);
  const away = Number(row.away_score);
  if (!Number.isSafeInteger(home) || !Number.isSafeInteger(away) || home < 0 || away < 0) return null;
  return home > away ? "1" : home < away ? "2" : "X";
}

export function selectGlobalOwnerHistoryForTarget(
  target: Pick<HistoricalMatchRow, "country" | "competition" | "kickoff_at">,
  history: HistoricalMatchRow[],
): HistoricalMatchRow[] {
  const cutoff = Date.parse(String(target.kickoff_at ?? ""));
  const country = normalized(target.country);
  const competition = normalized(target.competition);
  return history.filter((row) =>
    normalized(row.country) === country &&
    normalized(row.competition) === competition &&
    Date.parse(String(row.kickoff_at ?? "")) < cutoff
  );
}

function baselineProbabilities(
  target: HistoricalMatchRow,
  history: HistoricalMatchRow[],
): [number, number, number] | null {
  const cutoff = Date.parse(String(target.kickoff_at ?? ""));
  const country = normalized(target.country);
  const competition = normalized(target.competition);
  const prior = history.filter((row) =>
    normalized(row.country) === country &&
    normalized(row.competition) === competition &&
    Date.parse(String(row.kickoff_at ?? "")) < cutoff
  );
  if (prior.length < 10) return null;
  const counts = [1, 1, 1];
  for (const row of prior) {
    const actual = outcome(row);
    if (!actual) continue;
    const index = actual === "1" ? 0 : actual === "X" ? 1 : 2;
    counts[index] = (counts[index] ?? 0) + 1;
  }
  const total = counts.reduce((sum, value) => sum + value, 0);
  return counts.map((value) => value / total) as [number, number, number];
}

function splitChronologically<T>(rows: T[]): { development: T[]; validation: T[]; holdout: T[] } {
  const devEnd = Math.floor(rows.length * 0.6);
  const validationEnd = Math.floor(rows.length * 0.8);
  return {
    development: rows.slice(0, devEnd),
    validation: rows.slice(devEnd, validationEnd),
    holdout: rows.slice(validationEnd),
  };
}

function evaluate(
  targets: HistoricalMatchRow[],
  history: HistoricalMatchRow[],
): ForecastRow[] {
  const output: ForecastRow[] = [];
  for (const target of targets) {
    const country = String(target.country ?? "");
    const competition = String(target.competition ?? "");
    // This deliberately mirrors production GLOBAL: same country + exact
    // competition, only results strictly before kickoff, and at most 17 rows.
    const priorHistory = selectGlobalOwnerHistoryForTarget(target, history);
    const home = summarizeTeamForm(
      priorHistory, target.home_team, target.kickoff_at ?? undefined,
      undefined, country, GLOBAL_BETA_MAX_MATCHES_PER_TEAM, competition,
    );
    const away = summarizeTeamForm(
      priorHistory, target.away_team, target.kickoff_at ?? undefined,
      undefined, country, GLOBAL_BETA_MAX_MATCHES_PER_TEAM, competition,
    );
    if (home.matches < 4 || away.matches < 4) continue;

    const picks = calculatePoissonPicks(home, away, {
      recency_half_life_days: GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS,
    }).filter((pick) => pick.market === "1X2");
    const find = (selection: "1" | "X" | "2") =>
      picks.find((pick) => pick.selection === selection)?.probability;
    const p1 = find("1");
    const px = find("X");
    const p2 = find("2");
    if (p1 == null || px == null || p2 == null) continue;
    const total = p1 + px + p2;
    const baseline = baselineProbabilities(target, priorHistory);
    const actual = outcome(target);
    if (!Number.isFinite(total) || total <= 0 || !baseline || !actual) continue;
    output.push({
      actual,
      model: [p1 / total, px / total, p2 / total],
      baseline,
    });
  }
  return output;
}

function calculateMetrics(rows: ForecastRow[], key: "model" | "baseline"): GlobalOwnerG3Metrics {
  if (!rows.length) {
    return { sample: 0, accuracy_percent: null, brier_score: null, log_loss: null, top_label_ece: null };
  }
  let correct = 0;
  let brier = 0;
  let logLoss = 0;
  const bins = Array.from({ length: 10 }, () => ({
    probabilities: [] as number[],
    hits: [] as number[],
  }));
  for (const row of rows) {
    const probabilities = row[key];
    const actualIndex = row.actual === "1" ? 0 : row.actual === "X" ? 1 : 2;
    const predictedIndex = probabilities.indexOf(Math.max(...probabilities));
    const hit = predictedIndex === actualIndex ? 1 : 0;
    correct += hit;
    brier += probabilities.reduce((sum, probability, index) =>
      sum + (probability - (index === actualIndex ? 1 : 0)) ** 2, 0);
    logLoss += -Math.log(Math.max(1e-12, probabilities[actualIndex] ?? 0));
    const confidence = probabilities[predictedIndex] ?? 0;
    const bin = bins[Math.min(9, Math.floor(confidence * 10))]!;
    bin.probabilities.push(confidence);
    bin.hits.push(hit);
  }
  const ece = bins.reduce((sum, bin) => {
    if (!bin.probabilities.length) return sum;
    const meanProbability = bin.probabilities.reduce((a, b) => a + b, 0) / bin.probabilities.length;
    const observed = bin.hits.reduce((a, b) => a + b, 0) / bin.hits.length;
    return sum + bin.probabilities.length / rows.length * Math.abs(meanProbability - observed);
  }, 0);
  return {
    sample: rows.length,
    accuracy_percent: correct / rows.length * 100,
    brier_score: brier / rows.length,
    log_loss: logLoss / rows.length,
    top_label_ece: ece,
  };
}

export interface GlobalOwnerG3Report {
  gate: "PASS" | "BLOCKED_INSUFFICIENT_OWNER_HISTORY" | "BLOCKED_MODEL_OR_SAMPLE" | "BLOCKED_MARKET_COMPARISON_UNAVAILABLE";
  owner_verified_history_fixtures: number;
  duplicate_fixture_ids_removed: number;
  development: { targets: number; evaluated: number; model: GlobalOwnerG3Metrics; baseline: GlobalOwnerG3Metrics };
  validation: { targets: number; evaluated: number; model: GlobalOwnerG3Metrics; baseline: GlobalOwnerG3Metrics };
  untouched_holdout: { targets: number; evaluated: number; model: GlobalOwnerG3Metrics; baseline: GlobalOwnerG3Metrics };
  market_implied_comparison: { status: "NOT_AVAILABLE_IN_OWNER_HISTORY_SOURCE"; sample: 0 };
  policy: {
    team_history_max: number;
    team_history_min: number;
    recency_half_life_days: number;
    exact_competition_scope: true;
    past_only: true;
    validation_min: number;
    holdout_min: number;
  };
  source_rows_truncated: boolean;
  shared_archive_history_rows_read: number;
  shared_archive_history_duplicates_ignored: number;
  production_coupon_gate: "NOT_APPROVED_REQUIRES_G4_AND_G6";
}

export function buildGlobalOwnerG3Report(
  rows: GlobalOwnerHistoryInput[],
  options: {
    sourceRowsTruncated?: boolean;
    archiveHistoryRows?: HistoricalMatchRow[];
  } = {},
): GlobalOwnerG3Report {
  const byId = new Map<string, HistoricalMatchRow>();
  const conflicts = new Set<string>();
  for (const row of rows) {
    const id = String(row.id ?? "").trim();
    if (!id || !isEligibleGlobalOwnerHistoryRow(row)) continue;
    const mapped: HistoricalMatchRow = {
      id,
      home_team: String(row.home_team),
      away_team: String(row.away_team),
      competition: String(row.competition),
      country: String(row.country),
      kickoff_at: new Date(String(row.kickoff_at)).toISOString(),
      home_score: Number(row.home_score),
      away_score: Number(row.away_score),
      source_type: "OWNER_VERIFIED",
    };
    const previous = byId.get(id);
    if (previous && (
      previous.home_score !== mapped.home_score ||
      previous.away_score !== mapped.away_score ||
      normalized(previous.competition) !== normalized(mapped.competition) ||
      normalized(previous.country) !== normalized(mapped.country)
    )) conflicts.add(id);
    else if (!previous) byId.set(id, mapped);
  }
  for (const id of conflicts) byId.delete(id);
  const ownerHistory = [...byId.values()].sort((a, b) =>
    Date.parse(String(a.kickoff_at)) - Date.parse(String(b.kickoff_at)) ||
    a.id.localeCompare(b.id)
  );
  const archiveRows = options.archiveHistoryRows ?? [];
  const mergedHistory = mergeEuropeanArchiveHistory(ownerHistory, archiveRows);
  const modelHistory = mergedHistory.rows.sort((a, b) =>
    Date.parse(String(a.kickoff_at)) - Date.parse(String(b.kickoff_at)) ||
    a.id.localeCompare(b.id)
  );
  const chronological = splitChronologically(ownerHistory);
  // Only authenticated owner fixtures are forecast targets. Shared archive
  // rows are allowed solely as strictly pre-kickoff model history, matching
  // the production GLOBAL scan's verified + GLOBAL_ARCHIVE input merge.
  const development = evaluate(chronological.development, modelHistory);
  const validation = evaluate(chronological.validation, modelHistory);
  const holdout = evaluate(chronological.holdout, modelHistory);
  const devModel = calculateMetrics(development, "model");
  const devBaseline = calculateMetrics(development, "baseline");
  const validationModel = calculateMetrics(validation, "model");
  const validationBaseline = calculateMetrics(validation, "baseline");
  const holdoutModel = calculateMetrics(holdout, "model");
  const holdoutBaseline = calculateMetrics(holdout, "baseline");
  const enoughSamples = validation.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS &&
    holdout.length >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS;
  const marketComparisonSample = 0;
  const marketComparisonAvailable = marketComparisonSample >= GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS;
  const modelNotMateriallyWorse = enoughSamples && marketComparisonAvailable &&
    validationModel.brier_score != null && validationBaseline.brier_score != null &&
    holdoutModel.brier_score != null && holdoutBaseline.brier_score != null &&
    validationModel.log_loss != null && validationBaseline.log_loss != null &&
    holdoutModel.log_loss != null && holdoutBaseline.log_loss != null &&
    validationModel.top_label_ece != null && validationBaseline.top_label_ece != null &&
    holdoutModel.top_label_ece != null && holdoutBaseline.top_label_ece != null &&
    validationModel.brier_score <= validationBaseline.brier_score + 0.01 &&
    holdoutModel.brier_score <= holdoutBaseline.brier_score + 0.01 &&
    validationModel.log_loss <= validationBaseline.log_loss + 0.02 &&
    holdoutModel.log_loss <= holdoutBaseline.log_loss + 0.02 &&
    validationModel.top_label_ece <= validationBaseline.top_label_ece + 0.03 &&
    holdoutModel.top_label_ece <= holdoutBaseline.top_label_ece + 0.03;
  const sourceRowsTruncated = options.sourceRowsTruncated === true;
  const sampleInsufficient = sourceRowsTruncated ||
    ownerHistory.length < GLOBAL_OWNER_G3_MIN_HISTORY_FIXTURES ||
    validation.length < GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS ||
    holdout.length < GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS;
  return {
    gate: sampleInsufficient
      ? "BLOCKED_INSUFFICIENT_OWNER_HISTORY"
      : !marketComparisonAvailable ? "BLOCKED_MARKET_COMPARISON_UNAVAILABLE"
      : modelNotMateriallyWorse ? "PASS" : "BLOCKED_MODEL_OR_SAMPLE",
    owner_verified_history_fixtures: ownerHistory.length,
    duplicate_fixture_ids_removed: conflicts.size,
    development: {
      targets: chronological.development.length,
      evaluated: development.length,
      model: devModel,
      baseline: devBaseline,
    },
    validation: {
      targets: chronological.validation.length,
      evaluated: validation.length,
      model: validationModel,
      baseline: validationBaseline,
    },
    untouched_holdout: {
      targets: chronological.holdout.length,
      evaluated: holdout.length,
      model: holdoutModel,
      baseline: holdoutBaseline,
    },
    market_implied_comparison: {
      status: "NOT_AVAILABLE_IN_OWNER_HISTORY_SOURCE",
      sample: 0,
    },
    source_rows_truncated: sourceRowsTruncated,
    shared_archive_history_rows_read: archiveRows.length,
    shared_archive_history_duplicates_ignored: mergedHistory.duplicate_archive_rows_ignored,
    policy: {
      team_history_max: GLOBAL_BETA_MAX_MATCHES_PER_TEAM,
      team_history_min: 4,
      recency_half_life_days: GLOBAL_OWNER_G3_RECENCY_HALF_LIFE_DAYS,
      exact_competition_scope: true,
      past_only: true,
      validation_min: GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS,
      holdout_min: GLOBAL_OWNER_G3_MIN_VALIDATION_FORECASTS,
    },
    production_coupon_gate: "NOT_APPROVED_REQUIRES_G4_AND_G6",
  };
}
