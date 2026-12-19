import { appendFile, readFile } from "node:fs/promises";
import {
  evaluateEuropeanArchiveHistoryDepthBacktest,
  type EuropeanArchiveBacktestTarget,
} from "../../server/utils/d1-poisson-archive-backtest";
import type { HistoricalMatchRow } from "../../server/utils/d1-prediction-engine";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Accept Wrangler's flat multi-statement JSON and the nested wrapper shape. */
function extractResultSets(payload: unknown): JsonRecord[][] {
  const sets: JsonRecord[][] = [];
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 8 || value == null) return;
    if (Array.isArray(value)) {
      if (value.length > 0 && value.every((item) => isRecord(item) && Array.isArray(item["results"]))) {
        for (const item of value) sets.push(item["results"] as JsonRecord[]);
        return;
      }
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (!isRecord(value)) return;
    const results = value["results"];
    if (Array.isArray(results)) {
      if (results.length > 0 && results.some((item) => isRecord(item) && Array.isArray(item["results"]))) {
        visit(results, depth + 1);
      } else {
        sets.push(results.filter(isRecord));
      }
      return;
    }
    if ("result" in value) visit(value["result"], depth + 1);
  };
  visit(payload);
  return sets;
}

function safeNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function safeText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim();
  return cleaned ? cleaned : null;
}

function parseTargets(rows: JsonRecord[]): EuropeanArchiveBacktestTarget[] {
  return rows.flatMap((row) => {
    const fixtureId = safeNumber(row["fixture_id"]);
    const leagueId = safeNumber(row["league_id"]);
    const competition = safeText(row["competition"]);
    const country = safeText(row["country"]);
    const kickoff = safeText(row["kickoff_at"]);
    const home = safeText(row["home_team"]);
    const away = safeText(row["away_team"]);
    const homeScore = safeNumber(row["fulltime_home"]);
    const awayScore = safeNumber(row["fulltime_away"]);
    if (fixtureId == null || fixtureId === 0 || leagueId == null || leagueId === 0 ||
        !competition || !country || !kickoff || !Number.isFinite(Date.parse(kickoff)) ||
        !home || !away || home === away || homeScore == null || homeScore < 0 ||
        awayScore == null || awayScore < 0) return [];
    return [{
      fixture_id: fixtureId,
      league_id: leagueId,
      competition,
      country,
      kickoff_at: new Date(kickoff).toISOString(),
      home_team: home,
      away_team: away,
      home_score: homeScore,
      away_score: awayScore,
    }];
  });
}

function parseArchiveRows(rows: JsonRecord[]): HistoricalMatchRow[] {
  return rows.flatMap((row) => {
    const fixtureId = safeNumber(row["fixture_id"]);
    const home = safeText(row["home_team"]);
    const away = safeText(row["away_team"]);
    const country = safeText(row["country"]);
    const competition = safeText(row["competition"]);
    const kickoff = safeText(row["kickoff_at"]);
    const homeScore = safeNumber(row["fulltime_home"]);
    const awayScore = safeNumber(row["fulltime_away"]);
    if (fixtureId == null || fixtureId === 0 || !home || !away || home === away ||
        !country || !competition || !kickoff || !Number.isFinite(Date.parse(kickoff)) ||
        homeScore == null || homeScore < 0 || awayScore == null || awayScore < 0) return [];
    return [{
      id: "EUROPEAN_ARCHIVE:" + fixtureId,
      home_team: home,
      away_team: away,
      country,
      competition,
      kickoff_at: new Date(kickoff).toISOString(),
      home_score: homeScore,
      away_score: awayScore,
      source_type: "EUROPEAN_ARCHIVE" as const,
    }];
  });
}

function metric(value: number | null): string {
  return value == null ? "n/a" : value.toFixed(4);
}

function percentage(value: number | null): string {
  return value == null ? "n/a" : value.toFixed(1) + "%";
}

async function main(): Promise<void> {
  const inputPath = process.argv[2];
  if (!inputPath) throw new Error("Missing Wrangler JSON input path.");
  const raw = await readFile(inputPath, "utf8");
  const parsed: unknown = JSON.parse(raw);
  const resultSets = extractResultSets(parsed);
  const debugSets = resultSets.map((rows, index) => ({
    index,
    length: rows.length,
    first_row_keys: rows[0] ? Object.keys(rows[0]) : [],
    first_row: rows[0] ?? null,
  }));
  console.log("Wrangler response structure:", JSON.stringify({
    top_level_type: Array.isArray(parsed) ? "array" : typeof parsed,
    top_level_length: Array.isArray(parsed) ? parsed.length : null,
    top_level_keys: isRecord(parsed) ? Object.keys(parsed) : [],
    result_set_count: resultSets.length,
    result_sets: debugSets,
  }));
  if (resultSets.length < 3) {
    throw new Error("Expected three Wrangler result sets (counts, targets, archive history), got " + resultSets.length);
  }

  const counts = resultSets[0]?.[0] ?? {};
  const archiveFixtures = safeNumber(counts["archive_fixtures"]) ?? 0;
  const archiveResults = safeNumber(counts["archive_results"]) ?? 0;
  const targets = parseTargets(resultSets[1] ?? []);
  const archiveRows = parseArchiveRows(resultSets[2] ?? []);
  if (!archiveResults || !targets.length || !archiveRows.length) {
    throw new Error("Production archive benchmark data is insufficient: counts=" +
      JSON.stringify({ archiveFixtures, archiveResults, targets: targets.length, archiveRows: archiveRows.length }) +
      "; parsed_result_sets=" + JSON.stringify(debugSets.map(({ index, length, first_row_keys }) => ({ index, length, first_row_keys }))));
  }

  // This is a public-archive-only benchmark. Every target receives the same
  // shared archive rows; the evaluator applies country and strict kickoff
  // cutoffs separately per target. No owner tables or user history are read.
  const historyByTarget = new Map<number, HistoricalMatchRow[]>(
    targets.map((target) => [target.fixture_id, archiveRows]),
  );
  const comparison = evaluateEuropeanArchiveHistoryDepthBacktest(targets, historyByTarget);
  const dixon = comparison.dixon_coles_comparison;
  const rows = [
    ["Model", "N", "Accuracy", "Brier", "Log loss", "ECE"],
    ["Poisson / 80 equal", comparison.history_80.predictions, percentage(comparison.history_80.accuracy_percent),
      metric(comparison.history_80.brier_score), metric(comparison.history_80.log_loss), metric(comparison.history_80.calibration_error)],
    ...comparison.recency_weighting_comparison.candidates.map((candidate) => [
      "Poisson recency " + candidate.half_life_days + "d", candidate.metrics.predictions,
      percentage(candidate.metrics.accuracy_percent), metric(candidate.metrics.brier_score),
      metric(candidate.metrics.log_loss), metric(candidate.metrics.calibration_error),
    ]),
    ...dixon.candidates.map((candidate) => [
      "Dixon-Coles rho " + candidate.rho.toFixed(2), candidate.metrics.predictions,
      percentage(candidate.metrics.accuracy_percent), metric(candidate.metrics.brier_score),
      metric(candidate.metrics.log_loss), metric(candidate.metrics.calibration_error),
    ]),
  ];
  const markdown = [
    "### Moneyball production archive-only walk-forward benchmark",
    "",
    "- Archive fixtures in D1: **" + archiveFixtures + "**",
    "- Completed archive results: **" + archiveResults + "**",
    "- Target fixtures (max 200, max 8 per league-season): **" + targets.length + "**",
    "- Archive rows loaded for chronological filtering: **" + archiveRows.length + "**",
    "- Paired history-depth fixtures: **" + comparison.paired_fixtures + "**",
    "- Paired Dixon-Coles fixtures: **" + dixon.paired_fixtures + "**",
    "- Reliability band: **" + comparison.reliability + "**",
    "",
    "| Model | N | Accuracy | Brier | Log loss | ECE |",
    "|---|---:|---:|---:|---:|---:|",
    ...rows.slice(1).map((row) => "| " + row.join(" | ") + " |"),
    "",
    "Dixon-Coles candidates are fixed rho sensitivity variants, not fitted on the test window. No user/owner tables were read. Every target is evaluated with archive history strictly before its kickoff.",
    "",
    "Positive Brier/log-loss improvement means the candidate score is lower than independent Poisson; higher accuracy alone is not sufficient for adoption.",
  ].join("\n");

  console.log(JSON.stringify({
    archive_fixtures: archiveFixtures,
    archive_results: archiveResults,
    target_fixtures: targets.length,
    archive_rows_loaded: archiveRows.length,
    reliability: comparison.reliability,
    paired_history_depth_fixtures: comparison.paired_fixtures,
    paired_dixon_coles_fixtures: dixon.paired_fixtures,
    history_10: comparison.history_10,
    history_80: comparison.history_80,
    recency_candidates: comparison.recency_weighting_comparison.candidates,
    dixon_coles_baseline: dixon.baseline_independent_poisson_80,
    dixon_coles_candidates: dixon.candidates,
    methodology: dixon.methodology,
  }, null, 2));

  const summaryPath = process.env["GITHUB_STEP_SUMMARY"];
  if (summaryPath) await appendFile(summaryPath, markdown + "\n");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
