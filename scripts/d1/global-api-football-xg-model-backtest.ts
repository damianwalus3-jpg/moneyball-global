import { readFile } from "node:fs/promises";
import {
  calculatePoissonPicks,
  summarizeTeamForm,
  type HistoricalMatchRow,
} from "../../server/utils/d1-prediction-engine";
import {
  getGlobalCompetitionTypeFromName,
  isEligibleApiFootballGlobalTargetCompetition,
} from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";
import { GLOBAL_BETA_MAX_MATCHES_PER_TEAM, GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES } from "../../server/utils/d1-global-beta-analysis";

type RecordValue = Record<string, unknown>;
interface Target extends HistoricalMatchRow {
  fixture_id: string;
  actual: "1" | "X" | "2";
  home_expected_goals: number | null;
  away_expected_goals: number | null;
}
interface ProbabilityRow {
  actual: "1" | "X" | "2";
  current: [number, number, number];
  xg: [number, number, number];
  baseline: [number, number, number];
}
interface Metrics {
  sample: number;
  accuracy_percent: number | null;
  brier_score: number | null;
  log_loss: number | null;
  top_label_ece: number | null;
}
const XG_BLEND_WEIGHT = 0.15;
const RECENCY_HALF_LIFE_DAYS = 730;
const MIN_XG_MATCHES_PER_TEAM = 4;
const MIN_EVALUATED_BLOCK = 30;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function extractRows(payload: unknown): RecordValue[] {
  const sets: RecordValue[][] = [];
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 8 || value == null) return;
    if (Array.isArray(value)) {
      if (value.length && value.every(item => isRecord(item) && Array.isArray(item["results"]))) {
        for (const item of value) sets.push(item["results"] as RecordValue[]);
        return;
      }
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (!isRecord(value)) return;
    if (Array.isArray(value["results"])) {
      const results = value["results"];
      if (results.length && results.some(item => isRecord(item) && Array.isArray(item["results"]))) visit(results, depth + 1);
      else sets.push(results.filter(isRecord));
      return;
    }
    if ("result" in value) visit(value["result"], depth + 1);
  };
  visit(payload);
  if (!sets.length) throw new Error("Wrangler output contains no result set.");
  return sets[0] ?? [];
}
function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.trim() || null;
}
function integer(value: unknown): number | null {
  const parsed = Number(value);
  return value == null || value === "" || !Number.isSafeInteger(parsed) ? null : parsed;
}
function finiteXg(value: unknown): number | null {
  const parsed = Number(value);
  return value == null || value === "" || !Number.isFinite(parsed) || parsed < 0 || parsed > 15 ? null : parsed;
}
function parseTargets(rows: RecordValue[]): { targets: Target[]; duplicates: number } {
  const byFixture = new Map<string, Target>();
  const conflicts = new Set<string>();
  for (const row of rows) {
    const fixtureId = text(row["fixture_id"]);
    const country = text(row["country"]);
    const competition = text(row["competition"]);
    const home = text(row["home_team"]);
    const away = text(row["away_team"]);
    const kickoff = text(row["kickoff_at"]);
    const homeScore = integer(row["fulltime_home"]);
    const awayScore = integer(row["fulltime_away"]);
    const xgSource = text(row["xg_source"]);
    const fixtureSource = text(row["fixture_source"]);
    if ((xgSource != null && xgSource !== "API-Football") || fixtureSource !== "API-Football" ||
        !fixtureId || !country || !competition || !home || !away || home === away ||
        !kickoff || !Number.isFinite(Date.parse(kickoff)) ||
        homeScore == null || homeScore < 0 || awayScore == null || awayScore < 0 ||
        isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + competition)) continue;
    const competitionType = getGlobalCompetitionTypeFromName(competition);
    if (!isEligibleApiFootballGlobalTargetCompetition(country, competition, competitionType)) continue;
    const hasCompleteXg = Number(row["xg_pair_available"]) === 1;
    const homeXg = hasCompleteXg ? finiteXg(row["home_expected_goals"]) : null;
    const awayXg = hasCompleteXg ? finiteXg(row["away_expected_goals"]) : null;
    const target: Target = {
      id: "API_FOOTBALL_ARCHIVE:" + fixtureId,
      fixture_id: fixtureId,
      country,
      competition,
      home_team: home,
      away_team: away,
      kickoff_at: new Date(kickoff).toISOString(),
      home_score: homeScore,
      away_score: awayScore,
      home_expected_goals: homeXg,
      away_expected_goals: awayXg,
      source_type: "GLOBAL_ARCHIVE",
      actual: homeScore > awayScore ? "1" : homeScore < awayScore ? "2" : "X",
    };
    const previous = byFixture.get(fixtureId);
    if (previous && (
      previous.home_score !== target.home_score ||
      previous.away_score !== target.away_score ||
      previous.country !== target.country ||
      previous.competition !== target.competition
    )) conflicts.add(fixtureId);
    else if (!previous) byFixture.set(fixtureId, target);
  }
  for (const id of conflicts) byFixture.delete(id);
  const targets = [...byFixture.values()].sort((a, b) =>
    Date.parse(String(a.kickoff_at)) - Date.parse(String(b.kickoff_at)) ||
    a.fixture_id.localeCompare(b.fixture_id)
  );
  return { targets, duplicates: conflicts.size };
}
function split<T>(rows: T[]) {
  const devEnd = Math.floor(rows.length * 0.6);
  const validationEnd = Math.floor(rows.length * 0.8);
  return {
    development: rows.slice(0, devEnd),
    validation: rows.slice(devEnd, validationEnd),
    holdout: rows.slice(validationEnd),
  };
}
function resultIndex(value: "1" | "X" | "2"): number {
  return value === "1" ? 0 : value === "X" ? 1 : 2;
}
function baselineProbabilities(target: Target, history: Target[]): [number, number, number] | null {
  const cutoff = Date.parse(target.kickoff_at ?? "");
  const prior = history.filter(row =>
    row.country.toLowerCase() === target.country.toLowerCase() &&
    row.competition.toLowerCase() === target.competition.toLowerCase() &&
    Date.parse(row.kickoff_at ?? "") < cutoff
  );
  if (prior.length < 10) return null;
  const counts = [1, 1, 1];
  for (const row of prior) counts[resultIndex(row.actual)] += 1;
  const total = counts.reduce((sum, value) => sum + value, 0);
  return counts.map(value => value / total) as [number, number, number];
}
function pick1x2(home: ReturnType<typeof summarizeTeamForm>, away: ReturnType<typeof summarizeTeamForm>, weight: number | null): [number, number, number] | null {
  const options = { recency_half_life_days: RECENCY_HALF_LIFE_DAYS, ...(weight == null ? {} : { xg_blend_weight: weight }) };
  const picks = calculatePoissonPicks(home, away, options).filter(pick => pick.market === "1X2");
  const values = (["1", "X", "2"] as const).map(selection =>
    picks.find(pick => pick.selection === selection)?.probability ?? null
  );
  if (values.some(value => value == null || !Number.isFinite(value))) return null;
  const total = values.reduce<number>((sum, value) => sum + Number(value), 0);
  if (total <= 0) return null;
  return values.map(value => Number(value) / total) as [number, number, number];
}
function evaluate(targets: Target[], history: Target[]): ProbabilityRow[] {
  const output: ProbabilityRow[] = [];
  for (const target of targets) {
    const cutoff = Date.parse(target.kickoff_at ?? "");
    const priorHistory = history.filter(row =>
      row.country.toLowerCase() === target.country.toLowerCase() &&
      row.competition.toLowerCase() === target.competition.toLowerCase() &&
      Date.parse(row.kickoff_at ?? "") < cutoff
    );
    const home = summarizeTeamForm(
      priorHistory, target.home_team, target.kickoff_at ?? undefined,
      undefined, target.country, GLOBAL_BETA_MAX_MATCHES_PER_TEAM, target.competition,
    );
    const away = summarizeTeamForm(
      priorHistory, target.away_team, target.kickoff_at ?? undefined,
      undefined, target.country, GLOBAL_BETA_MAX_MATCHES_PER_TEAM, target.competition,
    );
    if (home.matches < GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES || away.matches < GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES ||
        home.xg_matches < MIN_XG_MATCHES_PER_TEAM || away.xg_matches < MIN_XG_MATCHES_PER_TEAM) continue;
    const current = pick1x2(home, away, null);
    const xg = pick1x2(home, away, XG_BLEND_WEIGHT);
    const baseline = baselineProbabilities(target, priorHistory);
    if (!current || !xg || !baseline) continue;
    output.push({ actual: target.actual, current, xg, baseline });
  }
  return output;
}
function metrics(rows: ProbabilityRow[], key: "current" | "xg" | "baseline"): Metrics {
  if (!rows.length) return { sample: 0, accuracy_percent: null, brier_score: null, log_loss: null, top_label_ece: null };
  let correct = 0, brier = 0, logLoss = 0;
  const bins = Array.from({ length: 10 }, () => ({ confidence: [] as number[], hits: [] as number[] }));
  for (const row of rows) {
    const probs = row[key];
    const actual = resultIndex(row.actual);
    const predicted = probs.indexOf(Math.max(...probs));
    const hit = Number(predicted === actual);
    correct += hit;
    brier += probs.reduce((sum, p, index) => sum + (p - Number(index === actual)) ** 2, 0);
    logLoss += -Math.log(Math.max(1e-12, probs[actual] ?? 0));
    const confidence = probs[predicted] ?? 0;
    const bin = bins[Math.min(9, Math.floor(confidence * 10))]!;
    bin.confidence.push(confidence);
    bin.hits.push(hit);
  }
  const ece = bins.reduce((sum, bin) => {
    if (!bin.confidence.length) return sum;
    const mean = bin.confidence.reduce((a, b) => a + b, 0) / bin.confidence.length;
    const observed = bin.hits.reduce((a, b) => a + b, 0) / bin.hits.length;
    return sum + bin.confidence.length / rows.length * Math.abs(mean - observed);
  }, 0);
  return {
    sample: rows.length,
    accuracy_percent: correct / rows.length * 100,
    brier_score: brier / rows.length,
    log_loss: logLoss / rows.length,
    top_label_ece: ece,
  };
}
function groupedCoverage(targets: Target[]) {
  const map = new Map<string, { country: string; competition: string; fixtures: number; complete_xg: number }>();
  for (const target of targets) {
    const key = target.country + "|" + target.competition;
    const group = map.get(key) ?? { country: target.country, competition: target.competition, fixtures: 0, complete_xg: 0 };
    group.fixtures += 1;
    if (target.home_expected_goals != null && target.away_expected_goals != null) group.complete_xg += 1;
    map.set(key, group);
  }
  return [...map.values()].map(group => ({
    ...group,
    complete_xg_percent: group.fixtures ? group.complete_xg / group.fixtures * 100 : 0,
  })).sort((a, b) => b.fixtures - a.fixtures);
}

async function main(): Promise<void> {
  const inputPath = process.argv[2];
  if (!inputPath) throw new Error("Missing read-only API-Football GLOBAL archive JSON path.");
  const payload: unknown = JSON.parse(await readFile(inputPath, "utf8"));
  const parsed = parseTargets(extractRows(payload));
  const targets = parsed.targets;
  if (targets.length < 60) {
    console.log(JSON.stringify({
      gate: "BLOCKED_INSUFFICIENT_API_FOOTBALL_ARCHIVE_HISTORY",
      unique_api_football_global_fixtures: targets.length,
      complete_xg_fixtures: targets.filter(row => row.home_expected_goals != null && row.away_expected_goals != null).length,
      minimum_required: 60,
      source: "Shared API-Football archive only; not owner-specific and not settlement eligible.",
    }, null, 2));
    return;
  }
  const chronological = split(targets);
  const dev = evaluate(chronological.development, targets);
  const validation = evaluate(chronological.validation, targets);
  const holdout = evaluate(chronological.holdout, targets);
  const enoughSamples = validation.length >= MIN_EVALUATED_BLOCK && holdout.length >= MIN_EVALUATED_BLOCK;
  const validationCurrent = metrics(validation, "current");
  const validationXg = metrics(validation, "xg");
  const holdoutCurrent = metrics(holdout, "current");
  const holdoutXg = metrics(holdout, "xg");
  const xgResearchPass = enoughSamples &&
    validationCurrent.brier_score != null && validationXg.brier_score != null &&
    validationCurrent.log_loss != null && validationXg.log_loss != null &&
    validationCurrent.top_label_ece != null && validationXg.top_label_ece != null &&
    holdoutCurrent.brier_score != null && holdoutXg.brier_score != null &&
    holdoutCurrent.log_loss != null && holdoutXg.log_loss != null &&
    holdoutCurrent.top_label_ece != null && holdoutXg.top_label_ece != null &&
    validationXg.brier_score <= validationCurrent.brier_score + 0.005 &&
    holdoutXg.brier_score <= holdoutCurrent.brier_score + 0.005 &&
    validationXg.log_loss <= validationCurrent.log_loss + 0.01 &&
    holdoutXg.log_loss <= holdoutCurrent.log_loss + 0.01 &&
    validationXg.top_label_ece <= validationCurrent.top_label_ece + 0.03 &&
    holdoutXg.top_label_ece <= holdoutCurrent.top_label_ece + 0.03;

  const completeXg = targets.filter(row => row.home_expected_goals != null && row.away_expected_goals != null).length;
  const report = {
    gate: xgResearchPass ? "XG_RESEARCH_VALIDATION_PASS_ONLY" : enoughSamples ? "BLOCKED_XG_MODEL_OR_CALIBRATION" : "BLOCKED_INSUFFICIENT_XG_HISTORY",
    source: "Shared API-Football GLOBAL archive",
    owner_specific: false,
    settlement_eligible: false,
    chronological_split: "60/20/20",
    unique_api_football_global_fixtures: targets.length,
    duplicate_fixture_ids_removed: parsed.duplicates,
    complete_paired_xg_fixtures: completeXg,
    complete_paired_xg_coverage_percent: completeXg / targets.length * 100,
    xg_weight: XG_BLEND_WEIGHT,
    xg_weight_policy: "Predeclared research candidate; no holdout tuning.",
    model_history_policy: {
      team_history_max: GLOBAL_BETA_MAX_MATCHES_PER_TEAM,
      team_history_min: GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES,
      xg_history_min_per_team: MIN_XG_MATCHES_PER_TEAM,
      recency_half_life_days: RECENCY_HALF_LIFE_DAYS,
      exact_country_and_competition: true,
      past_only: true,
    },
    split: {
      development: { targets: chronological.development.length, evaluated: dev.length, current: metrics(dev, "current"), xg: metrics(dev, "xg"), baseline: metrics(dev, "baseline") },
      validation: { targets: chronological.validation.length, evaluated: validation.length, current: validationCurrent, xg: validationXg, baseline: metrics(validation, "baseline") },
      untouched_holdout: { targets: chronological.holdout.length, evaluated: holdout.length, current: holdoutCurrent, xg: holdoutXg, baseline: metrics(holdout, "baseline") },
    },
    by_competition_xg_coverage: groupedCoverage(targets).slice(0, 100),
    xg_research_policy: "Requires at least 30 paired xG forecasts in validation and untouched holdout. xG Brier may not exceed current model by more than 0.005, log loss by more than 0.01 and top-label ECE by more than 0.03 in both blocks.",
    production_activation: "NOT_APPROVED_REQUIRES_OWNER_G3_G4_G6_AND_REVIEW",
    market_comparison: "NOT_PERFORMED",
  };
  console.log(JSON.stringify(report, null, 2));
}
void main().catch(error => {
  console.error(error instanceof Error ? error.message : "GLOBAL_XG_BACKTEST_FAILED");
  process.exitCode = 1;
});
