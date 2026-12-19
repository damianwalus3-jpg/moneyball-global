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
  const makeComparison = (subset: EuropeanArchiveBacktestTarget[]) => {
    const historyByTarget = new Map<number, HistoricalMatchRow[]>(
      subset.map((target) => [target.fixture_id, archiveRows]),
    );
    return evaluateEuropeanArchiveHistoryDepthBacktest(subset, historyByTarget);
  };
  const orderedTargets = [...targets].sort((a, b) =>
    Date.parse(a.kickoff_at) - Date.parse(b.kickoff_at) || a.fixture_id - b.fixture_id);
  const fullComparison = makeComparison(orderedTargets);
  // Tune/select candidates only on the earliest 2/3. The final 1/3 is a
  // strictly later holdout used for the decision; no random shuffling.
  const splitIndex = Math.max(1, Math.min(orderedTargets.length - 1, Math.floor(orderedTargets.length * 2 / 3)));
  const developmentTargets = orderedTargets.slice(0, splitIndex);
  const holdoutTargets = orderedTargets.slice(splitIndex);
  const development = makeComparison(developmentTargets);
  const holdout = makeComparison(holdoutTargets);

  const modelRows = (comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>) => {
    const dixon = comparison.dixon_coles_comparison;
    return [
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
  };
  const markdownTable = (rows: (string | number)[][]) => [
    "| Model | N | Accuracy | Brier | Log loss | ECE |",
    "|---|---:|---:|---:|---:|---:|",
    ...rows.slice(1).map((row) => "| " + row.join(" | ") + " |"),
  ];
  const firstDate = orderedTargets[0]?.kickoff_at ?? "n/a";
  const lastDate = orderedTargets[orderedTargets.length - 1]?.kickoff_at ?? "n/a";
  const holdoutDixon = holdout.dixon_coles_comparison;
  const holdoutBestRecency = holdout.recency_weighting_comparison.candidates
    .slice()
    .sort((a, b) => (a.metrics.brier_score ?? Infinity) - (b.metrics.brier_score ?? Infinity))[0] ?? null;
  const markdown = [
    "### Moneyball production archive-only chronological holdout benchmark",
    "",
    "- Archive fixtures in D1: **" + archiveFixtures + "**",
    "- Completed archive results: **" + archiveResults + "**",
    "- Stratified target fixtures across 2025+: **" + targets.length + "**",
    "- Target kickoff range: **" + firstDate + "** to **" + lastDate + "**",
    "- Archive rows loaded for chronological filtering: **" + archiveRows.length + "**",
    "- Development period: **" + developmentTargets.length + "** earliest targets, through " + (developmentTargets[developmentTargets.length - 1]?.kickoff_at ?? "n/a"),
    "- Untouched chronological holdout: **" + holdoutTargets.length + "** later targets, from " + (holdoutTargets[0]?.kickoff_at ?? "n/a"),
    "- No owner/user tables are read; each target history is strictly before its kickoff.",
    "",
    "#### Development (earliest 2/3)",
    ...markdownTable(modelRows(development)),
    "",
    "#### Holdout (later 1/3; use this for model decision)",
    ...markdownTable(modelRows(holdout)),
    "",
    "#### Full sample (descriptive only)",
    ...markdownTable(modelRows(fullComparison)),
    "",
    "Candidate rho/half-life values are fixed before the holdout. Positive Brier/log-loss improvement means lower error than independent Poisson; accuracy alone is not sufficient for adoption.",
    "Do not switch the live scanner unless a candidate improves the later holdout on Brier/log loss and calibration with adequate paired sample size.",
  ].join("\n");

  console.log(JSON.stringify({
    archive_fixtures: archiveFixtures,
    archive_results: archiveResults,
    target_fixtures: targets.length,
    target_start: firstDate,
    target_end: lastDate,
    archive_rows_loaded: archiveRows.length,
    development: {
      targets: developmentTargets.length,
      start: developmentTargets[0]?.kickoff_at,
      end: developmentTargets[developmentTargets.length - 1]?.kickoff_at,
      history_80: development.history_80,
      recency_candidates: development.recency_weighting_comparison.candidates,
      dixon_coles_baseline: development.dixon_coles_comparison.baseline_independent_poisson_80,
      dixon_coles_candidates: development.dixon_coles_comparison.candidates,
    },
    holdout: {
      targets: holdoutTargets.length,
      start: holdoutTargets[0]?.kickoff_at,
      end: holdoutTargets[holdoutTargets.length - 1]?.kickoff_at,
      history_10: holdout.history_10,
      history_80: holdout.history_80,
      recency_candidates: holdout.recency_weighting_comparison.candidates,
      dixon_coles_baseline: holdoutDixon.baseline_independent_poisson_80,
      dixon_coles_candidates: holdoutDixon.candidates,
      best_recency_by_brier: holdoutBestRecency?.half_life_days ?? null,
    },
    full_sample: {
      history_10: fullComparison.history_10,
      history_80: fullComparison.history_80,
      recency_candidates: fullComparison.recency_weighting_comparison.candidates,
      dixon_coles_baseline: fullComparison.dixon_coles_comparison.baseline_independent_poisson_80,
      dixon_coles_candidates: fullComparison.dixon_coles_comparison.candidates,
    },
  }, null, 2));

  const summaryPath = process.env["GITHUB_STEP_SUMMARY"];
  if (summaryPath) await appendFile(summaryPath, markdown + "\n");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
