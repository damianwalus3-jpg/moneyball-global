import { readFile } from "node:fs/promises";
import {
  calculatePoissonPicks,
  summarizeTeamForm,
  type HistoricalMatchRow,
} from "../../server/utils/d1-prediction-engine";
import { isEligibleApiFootballGlobalTargetCompetition } from "../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization";

type RecordValue = Record<string, unknown>;
interface Target extends Omit<HistoricalMatchRow, "country" | "competition" | "kickoff_at" | "home_team" | "away_team" | "home_score" | "away_score"> {
  fixture_id: string;
  country: string;
  competition: string;
  kickoff_at: string;
  home_team: string;
  away_team: string;
  home_score: number;
  away_score: number;
  actual: "1" | "X" | "2";
}
interface Score {
  fixture_id: string;
  country: string;
  competition: string;
  kickoff_at: string;
  actual: "1" | "X" | "2";
  model: [number, number, number];
  baseline: [number, number, number];
}
interface Metrics {
  sample: number;
  accuracy_percent: number | null;
  brier_score: number | null;
  log_loss: number | null;
  top_label_ece: number | null;
  calibration_bins: Array<{ lower: number; upper: number; sample: number; mean_probability: number | null; observed_rate: number | null }>;
}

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
  const result = value.trim();
  return result || null;
}
function integer(value: unknown): number | null {
  const parsed = Number(value);
  return value == null || value === "" || !Number.isSafeInteger(parsed) ? null : parsed;
}
function parseTargets(rows: RecordValue[]): Target[] {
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
    if (!fixtureId || !country || !competition || !home || !away || home === away ||
        !kickoff || !Number.isFinite(Date.parse(kickoff)) ||
        homeScore == null || homeScore < 0 || awayScore == null || awayScore < 0 ||
        isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + competition) ||
        !isEligibleApiFootballGlobalTargetCompetition(country, competition, "League") &&
        !isEligibleApiFootballGlobalTargetCompetition(country, competition, "Cup")) continue;
    const target: Target = {
      id: fixtureId,
      fixture_id: fixtureId,
      country,
      competition,
      home_team: home,
      away_team: away,
      kickoff_at: new Date(kickoff).toISOString(),
      home_score: homeScore,
      away_score: awayScore,
      actual: homeScore > awayScore ? "1" : homeScore < awayScore ? "2" : "X",
    };
    const previous = byFixture.get(fixtureId);
    if (previous && (previous.home_score !== homeScore || previous.away_score !== awayScore ||
        previous.country !== country || previous.competition !== competition)) conflicts.add(fixtureId);
    else if (!previous) byFixture.set(fixtureId, target);
  }
  for (const id of conflicts) byFixture.delete(id);
  return [...byFixture.values()].sort((a, b) =>
    Date.parse(a.kickoff_at ?? "") - Date.parse(b.kickoff_at ?? "") ||
    a.fixture_id.localeCompare(b.fixture_id));
}
function baselineProbabilities(target: Target, history: Target[]): [number, number, number] | null {
  const cutoff = Date.parse(target.kickoff_at ?? "");
  const prior = history.filter(row =>
    row.country.toLowerCase() === target.country.toLowerCase() &&
    row.competition.toLowerCase() === target.competition.toLowerCase() &&
    Date.parse(row.kickoff_at ?? "") < cutoff);
  if (prior.length < 10) return null;
  const counts = [1, 1, 1];
  for (const row of prior) {
    const index = row.actual === "1" ? 0 : row.actual === "X" ? 1 : 2;
    counts[index] = (counts[index] ?? 0) + 1;
  }
  const total = counts.reduce((sum, value) => sum + value, 0);
  return counts.map(value => value / total) as [number, number, number];
}
function metrics(rows: Score[], key: "model" | "baseline"): Metrics {
  if (!rows.length) return { sample: 0, accuracy_percent: null, brier_score: null, log_loss: null, top_label_ece: null, calibration_bins: [] };
  let correct = 0, brier = 0, logLoss = 0;
  const bins = Array.from({ length: 10 }, (_, index) => ({ lower: index / 10, upper: (index + 1) / 10, values: [] as number[], hits: [] as number[] }));
  for (const row of rows) {
    const probabilities = row[key];
    const actualIndex = row.actual === "1" ? 0 : row.actual === "X" ? 1 : 2;
    const predictedIndex = probabilities.indexOf(Math.max(...probabilities));
    const hit = predictedIndex === actualIndex ? 1 : 0;
    if (hit) correct++;
    brier += probabilities.reduce((sum, probability, index) => sum + (probability - (index === actualIndex ? 1 : 0)) ** 2, 0);
    logLoss += -Math.log(Math.max(1e-12, probabilities[actualIndex]));
    const confidence = probabilities[predictedIndex];
    const bin = bins[Math.min(9, Math.floor(confidence * 10))]!;
    bin.values.push(confidence);
    bin.hits.push(hit);
  }
  const calibrationBins = bins.map(bin => ({
    lower: bin.lower, upper: bin.upper, sample: bin.values.length,
    mean_probability: bin.values.length ? bin.values.reduce((a, b) => a + b, 0) / bin.values.length : null,
    observed_rate: bin.hits.length ? bin.hits.reduce((a, b) => a + b, 0) / bin.hits.length : null,
  }));
  const ece = calibrationBins.reduce((sum, bin) =>
    sum + (bin.sample / rows.length) * (bin.mean_probability == null || bin.observed_rate == null ? 0 : Math.abs(bin.mean_probability - bin.observed_rate)), 0);
  return {
    sample: rows.length,
    accuracy_percent: correct / rows.length * 100,
    brier_score: brier / rows.length,
    log_loss: logLoss / rows.length,
    top_label_ece: ece,
    calibration_bins: calibrationBins,
  };
}
function evaluate(targets: Target[], history: Target[]): Score[] {
  const output: Score[] = [];
  for (const target of targets) {
    const home = summarizeTeamForm(history, target.home_team, target.kickoff_at ?? undefined, undefined, target.country, 80, target.competition);
    const away = summarizeTeamForm(history, target.away_team, target.kickoff_at ?? undefined, undefined, target.country, 80, target.competition);
    if (home.matches < 4 || away.matches < 4) continue;
    const picks = calculatePoissonPicks(home, away, { recency_half_life_days: 730 });
    const oneXTwo = picks.filter(pick => pick.market === "1X2");
    const find = (selection: "1" | "X" | "2") => oneXTwo.find(pick => pick.selection === selection)?.probability;
    const p1 = find("1"), px = find("X"), p2 = find("2");
    if (p1 == null || px == null || p2 == null) continue;
    const total = p1 + px + p2;
    if (!Number.isFinite(total) || total <= 0) continue;
    const baseline = baselineProbabilities(target, history);
    if (!baseline) continue;
    output.push({
      fixture_id: target.fixture_id,
      country: target.country,
      competition: target.competition,
      kickoff_at: target.kickoff_at ?? "",
      actual: target.actual,
      model: [p1 / total, px / total, p2 / total],
      baseline,
    });
  }
  return output;
}
function split<T>(rows: T[]): { development: T[]; validation: T[]; holdout: T[] } {
  const devEnd = Math.floor(rows.length * 0.6);
  const validationEnd = Math.floor(rows.length * 0.8);
  return { development: rows.slice(0, devEnd), validation: rows.slice(devEnd, validationEnd), holdout: rows.slice(validationEnd) };
}
function grouped(rows: Score[]): Array<{ country: string; competition: string; metrics: Metrics }> {
  const groups = new Map<string, Score[]>();
  for (const row of rows) {
    const key = row.country.toLowerCase() + "|" + row.competition.toLowerCase();
    const bucket = groups.get(key) ?? [];
    bucket.push(row);
    groups.set(key, bucket);
  }
  return [...groups.values()].map(bucket => ({
    country: bucket[0]!.country,
    competition: bucket[0]!.competition,
    metrics: metrics(bucket, "model"),
  })).sort((a, b) => b.metrics.sample - a.metrics.sample);
}
async function main(): Promise<void> {
  const inputPath = process.argv[2];
  if (!inputPath) throw new Error("Missing read-only GLOBAL D1 benchmark JSON path.");
  const payload: unknown = JSON.parse(await readFile(inputPath, "utf8"));
  const targets = parseTargets(extractRows(payload));
  if (targets.length < 60) {
    console.log(JSON.stringify({ gate: "BLOCKED_INSUFFICIENT_GLOBAL_HISTORY", unique_verified_fixtures: targets.length, minimum_required: 60 }, null, 2));
    process.exitCode = 0;
    return;
  }
  const chronological = split(targets);
  const dev = evaluate(chronological.development, targets);
  const validation = evaluate(chronological.validation, targets);
  const holdout = evaluate(chronological.holdout, targets);
  const devModel = metrics(dev, "model"), devBaseline = metrics(dev, "baseline");
  const validationModel = metrics(validation, "model"), validationBaseline = metrics(validation, "baseline");
  const holdoutModel = metrics(holdout, "model"), holdoutBaseline = metrics(holdout, "baseline");
  const enoughSamples = validation.length >= 30 && holdout.length >= 30;
  const modelNotMateriallyWorse = enoughSamples &&
    validationModel.brier_score! <= validationBaseline.brier_score! + 0.01 &&
    holdoutModel.brier_score! <= holdoutBaseline.brier_score! + 0.01 &&
    validationModel.log_loss! <= validationBaseline.log_loss! + 0.02 &&
    holdoutModel.log_loss! <= holdoutBaseline.log_loss! + 0.02 &&
    validationModel.top_label_ece! <= validationBaseline.top_label_ece! + 0.03 &&
    holdoutModel.top_label_ece! <= holdoutBaseline.top_label_ece! + 0.03;
  const report = {
    gate: modelNotMateriallyWorse ? "PASS" : "BLOCKED_MODEL_OR_SAMPLE",
    source: "verified API-Football-Global-History only",
    history_start: "2024-01-01",
    unique_verified_fixtures: targets.length,
    chronological_targets: targets.length,
    split: {
      development: { targets: chronological.development.length, evaluated: dev.length, model: devModel, baseline: devBaseline },
      validation: { targets: chronological.validation.length, evaluated: validation.length, model: validationModel, baseline: validationBaseline },
      untouched_holdout: { targets: chronological.holdout.length, evaluated: holdout.length, model: holdoutModel, baseline: holdoutBaseline },
    },
    by_country_competition: grouped([...dev, ...validation, ...holdout]),
    market_implied_comparison: { status: "NOT_AVAILABLE_IN_GLOBAL_HISTORY_RESULT_EXPORT", sample: 0, note: "No historical pre-kickoff bookmaker snapshots were included in this verified-result-only export. G4 snapshots must be joined in a separate read-only odds-D1 query when available." },
    leakage_policy: "Each target uses only same-country, exact-competition results with kickoff strictly earlier than the target. Targets are chronologically split 60/20/20; no random split.",
    promotion_policy: "At least 30 evaluated forecasts in validation and untouched holdout; Brier <= baseline +0.01, log loss <= baseline +0.02 and top-label ECE <= baseline +0.03 in both blocks.",
  };
  console.log(JSON.stringify(report, null, 2));
  if (!modelNotMateriallyWorse) process.exitCode = 0;
}
void main().catch(error => {
  console.error(error instanceof Error ? error.message : "GLOBAL_G3_BENCHMARK_FAILED");
  process.exitCode = 1;
});
