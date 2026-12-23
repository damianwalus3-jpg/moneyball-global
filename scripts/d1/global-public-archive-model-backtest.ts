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
  archive_provider: string;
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
  market?: [number, number, number];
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
    const sourceType = text(row["source_type"]);
    const archiveProvider = text(row["archive_provider"]);
    const country = text(row["country"]);
    const competition = text(row["competition"]);
    const home = text(row["home_team"]);
    const away = text(row["away_team"]);
    const kickoff = text(row["kickoff_at"]);
    const homeScore = integer(row["fulltime_home"]);
    const awayScore = integer(row["fulltime_away"]);
    if (sourceType !== "GLOBAL_ARCHIVE" || archiveProvider !== "OpenFootball" ||
        !fixtureId || !country || !competition || !home || !away || home === away ||
        !kickoff || !Number.isFinite(Date.parse(kickoff)) ||
        homeScore == null || homeScore < 0 || awayScore == null || awayScore < 0 ||
        isExcludedSeniorTeam(home) || isExcludedSeniorTeam(away) ||
        isWomensTeam(home + " " + away + " " + competition) ||
        !isEligibleApiFootballGlobalTargetCompetition(country, competition, "League") &&
        !isEligibleApiFootballGlobalTargetCompetition(country, competition, "Cup")) continue;
    const target: Target = {
      id: "GLOBAL_ARCHIVE:" + fixtureId,
      fixture_id: fixtureId,
      source_type: "GLOBAL_ARCHIVE",
      archive_provider: archiveProvider,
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
const GENERIC_GLOBAL_COUNTRIES = new Set([
  "world", "international", "international clubs", "europe", "uefa", "unknown",
  "asia", "africa", "north america", "south america", "central america",
  "oceania", "caribbean", "caf", "afc", "concacaf", "ofc",
]);
function isGenericGlobalCountry(value: string): boolean {
  const key = value.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase().replace(/[^\\p{L}\\p{N}]+/gu, " ").trim();
  return GENERIC_GLOBAL_COUNTRIES.has(key);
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
interface OddsQuote {
  fixture_id: string;
  provider: string;
  bookmaker: string;
  selection: "1" | "X" | "2";
  odds: number;
  captured_at: string;
  price_timestamp: string;
}
function parseMarketOdds(rows: RecordValue[], targets: Target[]): Map<string, [number, number, number]> {
  const kickoffById = new Map(targets.map(target => [target.fixture_id, Date.parse(target.kickoff_at)]));
  const groups = new Map<string, Map<string, OddsQuote>>();
  for (const row of rows) {
    const fixture_id = text(row["fixture_id"]);
    const provider = text(row["provider"]);
    const bookmaker = text(row["bookmaker"]);
    const selection = text(row["selection"]);
    const odds = Number(row["odds"]);
    const captured_at = text(row["captured_at"]);
    const price_timestamp = text(row["price_timestamp"]);
    const phase = String(row["phase"] ?? "").trim().toLowerCase();
    const suspended = row["suspended"] === true || Number(row["suspended"]) === 1 ||
      String(row["suspended"] ?? "").trim().toLowerCase() === "true";
    if (!fixture_id || !kickoffById.has(fixture_id) || !provider || !bookmaker ||
        !["1", "X", "2"].includes(selection ?? "") || !Number.isFinite(odds) || odds <= 1 ||
        !captured_at || !price_timestamp || !Number.isFinite(Date.parse(captured_at)) ||
        !Number.isFinite(Date.parse(price_timestamp)) || suspended ||
        !["prematch", "pre_match"].includes(phase)) continue;
    const key = fixture_id + "|" + provider + "|" + bookmaker;
    const group = groups.get(key) ?? new Map<string, OddsQuote>();
    const quote: OddsQuote = { fixture_id, provider, bookmaker, selection: selection as OddsQuote["selection"], odds, captured_at, price_timestamp };
    const previous = group.get(quote.selection);
    if (!previous || Date.parse(quote.captured_at) > Date.parse(previous.captured_at)) group.set(quote.selection, quote);
    groups.set(key, group);
  }
  const output = new Map<string, [number, number, number]>();
  const newestByFixture = new Map<string, number>();
  for (const group of groups.values()) {
    const first = group.values().next().value as OddsQuote | undefined;
    if (!first || group.size !== 3) continue;
    const kickoff = kickoffById.get(first.fixture_id);
    if (kickoff == null) continue;
    const quotes = ["1", "X", "2"].map(selection => group.get(selection)!).filter(Boolean);
    if (quotes.length !== 3) continue;
    const captured = quotes.map(quote => Date.parse(quote.captured_at));
    const prices = quotes.map(quote => Date.parse(quote.price_timestamp));
    if (captured.some(time => time > kickoff || kickoff - time > 6 * 60 * 60 * 1000) ||
        prices.some(time => time > kickoff || kickoff - time > 6 * 60 * 60 * 1000) ||
        Math.max(...captured) - Math.min(...captured) > 60 * 60 * 1000) continue;
    const latest = Math.max(...captured);
    if (latest <= (newestByFixture.get(first.fixture_id) ?? -Infinity)) continue;
    const inverse = quotes.map(quote => 1 / quote.odds);
    const total = inverse.reduce((sum, value) => sum + value, 0);
    if (!Number.isFinite(total) || total <= 0) continue;
    output.set(first.fixture_id, inverse.map(value => value / total) as [number, number, number]);
    newestByFixture.set(first.fixture_id, latest);
  }
  return output;
}
function metrics(rows: Score[], key: "model" | "baseline" | "market"): Metrics {
  const usable = rows.filter(row => key !== "market" || row.market != null);
  if (!usable.length) return { sample: 0, accuracy_percent: null, brier_score: null, log_loss: null, top_label_ece: null, calibration_bins: [] };
  let correct = 0, brier = 0, logLoss = 0;
  const bins = Array.from({ length: 10 }, (_, index) => ({ lower: index / 10, upper: (index + 1) / 10, values: [] as number[], hits: [] as number[] }));
  for (const row of usable) {
    const probabilities = key === "market" ? row.market! : key === "model" ? row.model : row.baseline;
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
    sum + (bin.sample / usable.length) * (bin.mean_probability == null || bin.observed_rate == null ? 0 : Math.abs(bin.mean_probability - bin.observed_rate)), 0);
  return {
    sample: usable.length,
    accuracy_percent: correct / usable.length * 100,
    brier_score: brier / usable.length,
    log_loss: logLoss / usable.length,
    top_label_ece: ece,
    calibration_bins: calibrationBins,
  };
}
function evaluate(targets: Target[], history: Target[], oddsByFixture: Map<string, [number, number, number]>): Score[] {
  const output: Score[] = [];
  for (const target of targets) {
    // Keep the research benchmark in parity with the deployed GLOBAL model:
    // exact country + competition, 17 recent matches per team, and only
    // earlier fixtures (summarizeTeamForm applies the target kickoff cutoff).
    const targetCompetition = target.competition;
    const home = summarizeTeamForm(history, target.home_team, target.kickoff_at ?? undefined, undefined, target.country, GLOBAL_BETA_MAX_MATCHES_PER_TEAM, targetCompetition);
    const away = summarizeTeamForm(history, target.away_team, target.kickoff_at ?? undefined, undefined, target.country, GLOBAL_BETA_MAX_MATCHES_PER_TEAM, targetCompetition);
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
      ...(oddsByFixture.has(target.fixture_id) ? { market: oddsByFixture.get(target.fixture_id)! } : {}),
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
  const oddsPath = process.argv[3];
  const oddsPayload: unknown = oddsPath ? JSON.parse(await readFile(oddsPath, "utf8")) : null;
  const oddsRows = oddsPayload == null ? [] : extractRows(oddsPayload);
  const oddsByFixture = parseMarketOdds(oddsRows, targets);
  if (targets.length < 60) {
    console.log(JSON.stringify({
      model_validation_gate: "BLOCKED_INSUFFICIENT_PUBLIC_ARCHIVE_HISTORY",
      coupon_activation_gate: "BLOCKED_G4_G6",
      unique_public_archive_fixtures: targets.length,
      minimum_required: 60,
      source_policy: "OpenFootball public history is model-only and is never owner-verified or settlement eligible.",
    }, null, 2));
    process.exitCode = 0;
    return;
  }
  const chronological = split(targets);
  const dev = evaluate(chronological.development, targets, oddsByFixture);
  const validation = evaluate(chronological.validation, targets, oddsByFixture);
  const holdout = evaluate(chronological.holdout, targets, oddsByFixture);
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
  const devMarketPaired = dev.filter(row => row.market != null);
  const validationMarketPaired = validation.filter(row => row.market != null);
  const holdoutMarketPaired = holdout.filter(row => row.market != null);
  const marketSample = devMarketPaired.length + validationMarketPaired.length + holdoutMarketPaired.length;
  const report = {
    gate: modelNotMateriallyWorse ? "PASS" : "BLOCKED_MODEL_OR_SAMPLE",
    model_validation_gate: modelNotMateriallyWorse
      ? "PUBLIC_ARCHIVE_MODEL_VALIDATION_PASS_ONLY"
      : "BLOCKED_MODEL_OR_EVALUATION_SAMPLE",
    coupon_activation_gate: "BLOCKED_G4_G6",
    source: "OpenFootball public global/europe archive only",
    source_type: "GLOBAL_ARCHIVE",
    archive_provider: "OpenFootball",
    history_start: "2025-01-01",
    unique_public_archive_fixtures: targets.length,
    public_archive_results_are_settlement_eligible: false,
    chronological_targets: targets.length,
    split: {
      development: { targets: chronological.development.length, evaluated: dev.length, model: devModel, baseline: devBaseline },
      validation: { targets: chronological.validation.length, evaluated: validation.length, model: validationModel, baseline: validationBaseline },
      untouched_holdout: { targets: chronological.holdout.length, evaluated: holdout.length, model: holdoutModel, baseline: holdoutBaseline },
    },
    by_country_competition: grouped([...dev, ...validation, ...holdout]),
    market_implied_comparison: {
      status: marketSample ? "COMPARABLE_PREMATCH_SNAPSHOTS_FOUND" : "NO_MATCHED_HISTORICAL_PREMATCH_SNAPSHOTS",
      sample: marketSample,
      development: { model: metrics(devMarketPaired, "model"), market: metrics(devMarketPaired, "market"), baseline: metrics(devMarketPaired, "baseline"), paired_sample: devMarketPaired.length },
      validation: { model: metrics(validationMarketPaired, "model"), market: metrics(validationMarketPaired, "market"), baseline: metrics(validationMarketPaired, "baseline"), paired_sample: validationMarketPaired.length },
      untouched_holdout: { model: metrics(holdoutMarketPaired, "model"), market: metrics(holdoutMarketPaired, "market"), baseline: metrics(holdoutMarketPaired, "baseline"), paired_sample: holdoutMarketPaired.length },
      note: "Only complete 1X2 triplets from the same provider/bookmaker, unsuspended prematch phase, captured and priced no more than six hours before kickoff, with all three selections captured within one hour, are compared.",
    },
    leakage_policy: "Each target uses only earlier GLOBAL_ARCHIVE results from the exact same country and competition, capped to the 17 most recent matches per team. Targets are chronologically split 60/20/20; no random split.",
    production_model_parity: {
      team_history_max: GLOBAL_BETA_MAX_MATCHES_PER_TEAM,
      team_history_min: 4,
      recency_half_life_days: 730,
      exact_country_and_competition: true,
      future_results_excluded: true,
    },
    promotion_policy: "At least 30 evaluated forecasts in validation and untouched holdout; Brier <= baseline +0.01, log loss <= baseline +0.02 and top-label ECE <= baseline +0.03 in both blocks. Passing this public archive report does not activate coupons or settlement.",
    source_limitations: "OpenFootball records are public historical research data. They are not API-Football owner-verified results, not dual-source-confirmed settlement records, and are not eligible to settle predictions or coupons.",
    market_odds_limit: "Provider odds retained in D1 are limited to a recent window and cannot be paired as historical pre-kickoff odds with the full public archive sample by exact provider fixture ID. No market comparison is claimed unless exact triplets are matched.",
  };
  console.log(JSON.stringify(report, null, 2));
  if (!modelNotMateriallyWorse) process.exitCode = 0;
}
void main().catch(error => {
  console.error(error instanceof Error ? error.message : "GLOBAL_G3_BENCHMARK_FAILED");
  process.exitCode = 1;
});
