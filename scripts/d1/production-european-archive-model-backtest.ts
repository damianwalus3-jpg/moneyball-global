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
    const leagueId = safeNumber(row["league_id"]);
    const home = safeText(row["home_team"]);
    const away = safeText(row["away_team"]);
    const country = safeText(row["country"]);
    const competition = safeText(row["competition"]);
    const kickoff = safeText(row["kickoff_at"]);
    const homeScore = safeNumber(row["fulltime_home"]);
    const awayScore = safeNumber(row["fulltime_away"]);
    if (fixtureId == null || fixtureId === 0 || leagueId == null || leagueId === 0 || !home || !away || home === away ||
        !country || !competition || !kickoff || !Number.isFinite(Date.parse(kickoff)) ||
        homeScore == null || homeScore < 0 || awayScore == null || awayScore < 0) return [];
    return [{
      id: "EUROPEAN_ARCHIVE:" + fixtureId,
      league_id: leagueId,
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
    return evaluateEuropeanArchiveHistoryDepthBacktest(subset, historyByTarget, { includeLeagueStrength: true, includeElo: true });
  };
  const orderedTargets = [...targets].sort((a, b) =>
    Date.parse(a.kickoff_at) - Date.parse(b.kickoff_at) || a.fixture_id - b.fixture_id);
  const fullComparison = makeComparison(orderedTargets);
  // Three chronological blocks: early 60% for candidate selection, the
  // middle 20% for stability checking, and the final 20% as untouched holdout.
  // Never randomize fixtures or let later results leak into earlier histories.
  if (orderedTargets.length < 20) {
    throw new Error("At least 20 stratified target fixtures are required for a 60/20/20 chronological split.");
  }
  const developmentEnd = Math.floor(orderedTargets.length * 0.6);
  const validationEnd = Math.floor(orderedTargets.length * 0.8);
  const developmentTargets = orderedTargets.slice(0, developmentEnd);
  const validationTargets = orderedTargets.slice(developmentEnd, validationEnd);
  const holdoutTargets = orderedTargets.slice(validationEnd);
  const development = makeComparison(developmentTargets);
  const validation = makeComparison(validationTargets);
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
      ...(comparison.league_strength_comparison?.candidates ?? []).map((candidate) => [
        "League strength prior " + candidate.venue_shrinkage_matches, candidate.metrics.predictions,
        percentage(candidate.metrics.accuracy_percent), metric(candidate.metrics.brier_score),
        metric(candidate.metrics.log_loss), metric(candidate.metrics.calibration_error),
      ]),
      ...(comparison.elo_blend_comparison?.candidates ?? []).map((candidate) => [
        "Chronological Elo blend " + candidate.blend_weight, candidate.metrics.predictions,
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
  const developmentBestRecency = development.recency_weighting_comparison.candidates
    .slice()
    .sort((a, b) => (a.metrics.brier_score ?? Infinity) - (b.metrics.brier_score ?? Infinity))[0] ?? null;
  const selectedRecencyValidation = validation.recency_weighting_comparison.candidates
    .find((candidate) => candidate.half_life_days === developmentBestRecency?.half_life_days) ?? null;
  const selectedRecencyHoldout = holdout.recency_weighting_comparison.candidates
    .find((candidate) => candidate.half_life_days === developmentBestRecency?.half_life_days) ?? null;
  const developmentBestLeagueStrength = development.league_strength_comparison?.candidates
    .slice()
    .sort((a, b) => (a.metrics.brier_score ?? Infinity) - (b.metrics.brier_score ?? Infinity))[0] ?? null;
  const selectedLeagueValidation = validation.league_strength_comparison?.candidates
    .find((candidate) => candidate.venue_shrinkage_matches === developmentBestLeagueStrength?.venue_shrinkage_matches) ?? null;
  const selectedLeagueHoldout = holdout.league_strength_comparison?.candidates
    .find((candidate) => candidate.venue_shrinkage_matches === developmentBestLeagueStrength?.venue_shrinkage_matches) ?? null;
  const developmentBestCalibration = development.probability_calibration_comparison.candidates
    .slice()
    .sort((a, b) => (a.metrics.log_loss ?? Infinity) - (b.metrics.log_loss ?? Infinity) ||
      (a.metrics.brier_score ?? Infinity) - (b.metrics.brier_score ?? Infinity))[0] ?? null;
  const selectedCalibrationValidation = validation.probability_calibration_comparison.candidates
    .find((candidate) => candidate.temperature === developmentBestCalibration?.temperature) ?? null;
  const selectedCalibrationHoldout = holdout.probability_calibration_comparison.candidates
    .find((candidate) => candidate.temperature === developmentBestCalibration?.temperature) ?? null;
  const developmentBestElo = development.elo_blend_comparison?.candidates
    .slice()
    .sort((a, b) => (b.metrics.accuracy_percent ?? -Infinity) - (a.metrics.accuracy_percent ?? -Infinity) ||
      (a.metrics.brier_score ?? Infinity) - (b.metrics.brier_score ?? Infinity))[0] ?? null;
  const selectedEloValidation = validation.elo_blend_comparison?.candidates
    .find((candidate) => candidate.blend_weight === developmentBestElo?.blend_weight) ?? null;
  const selectedEloHoldout = holdout.elo_blend_comparison?.candidates
    .find((candidate) => candidate.blend_weight === developmentBestElo?.blend_weight) ?? null;
  const couponShortlistTable = (comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>) => [
    ["Variant", "Forecasts", "Picks >65%", "Coverage", "Hit rate", "Brier", "Log loss", "ECE"],
    ["Poisson / 80 equal", comparison.coupon_shortlist_comparison.baseline_equal_weighted_80.forecasts,
      comparison.coupon_shortlist_comparison.baseline_equal_weighted_80.shortlisted_fixtures,
      percentage(comparison.coupon_shortlist_comparison.baseline_equal_weighted_80.coverage_percent),
      percentage(comparison.coupon_shortlist_comparison.baseline_equal_weighted_80.accuracy_percent),
      metric(comparison.coupon_shortlist_comparison.baseline_equal_weighted_80.brier_score),
      metric(comparison.coupon_shortlist_comparison.baseline_equal_weighted_80.log_loss),
      metric(comparison.coupon_shortlist_comparison.baseline_equal_weighted_80.calibration_error)],
    ...comparison.coupon_shortlist_comparison.recency_candidates.map((candidate) => [
      "Recency " + candidate.half_life_days + "d", candidate.metrics.forecasts,
      candidate.metrics.shortlisted_fixtures, percentage(candidate.metrics.coverage_percent),
      percentage(candidate.metrics.accuracy_percent), metric(candidate.metrics.brier_score),
      metric(candidate.metrics.log_loss), metric(candidate.metrics.calibration_error),
    ]),
    ...(comparison.coupon_shortlist_comparison.elo_candidates ?? []).map((candidate) => [
      "Elo " + candidate.blend_weight, candidate.metrics.forecasts,
      candidate.metrics.shortlisted_fixtures, percentage(candidate.metrics.coverage_percent),
      percentage(candidate.metrics.accuracy_percent), metric(candidate.metrics.brier_score),
      metric(candidate.metrics.log_loss), metric(candidate.metrics.calibration_error),
    ]),
  ];
  const developmentBestCouponRecency = development.coupon_shortlist_comparison.recency_candidates
    .filter((candidate) => candidate.metrics.shortlisted_fixtures >= 30 && candidate.metrics.accuracy_percent != null)
    .slice()
    .sort((a, b) => (b.metrics.accuracy_percent ?? -Infinity) - (a.metrics.accuracy_percent ?? -Infinity) ||
      (a.metrics.brier_score ?? Infinity) - (b.metrics.brier_score ?? Infinity))[0] ?? null;
  const selectedCouponRecencyValidation = validation.coupon_shortlist_comparison.recency_candidates
    .find((candidate) => candidate.half_life_days === developmentBestCouponRecency?.half_life_days) ?? null;
  const selectedCouponRecencyHoldout = holdout.coupon_shortlist_comparison.recency_candidates
    .find((candidate) => candidate.half_life_days === developmentBestCouponRecency?.half_life_days) ?? null;
  const developmentBestCouponElo = (development.coupon_shortlist_comparison.elo_candidates ?? [])
    .filter((candidate) => candidate.metrics.shortlisted_fixtures >= 30 && candidate.metrics.accuracy_percent != null)
    .slice()
    .sort((a, b) => (b.metrics.accuracy_percent ?? -Infinity) - (a.metrics.accuracy_percent ?? -Infinity) ||
      (a.metrics.brier_score ?? Infinity) - (b.metrics.brier_score ?? Infinity))[0] ?? null;
  const selectedCouponEloValidation = (validation.coupon_shortlist_comparison.elo_candidates ?? [])
    .find((candidate) => candidate.blend_weight === developmentBestCouponElo?.blend_weight) ?? null;
  const selectedCouponEloHoldout = (holdout.coupon_shortlist_comparison.elo_candidates ?? [])
    .find((candidate) => candidate.blend_weight === developmentBestCouponElo?.blend_weight) ?? null;
  const calibrationTable = (comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>) => [
    ["Temperature", "N", "Accuracy", "Brier", "Log loss", "ECE"],
    ...comparison.probability_calibration_comparison.candidates.map((candidate) => [
      "T=" + candidate.temperature, candidate.metrics.predictions,
      percentage(candidate.metrics.accuracy_percent), metric(candidate.metrics.brier_score),
      metric(candidate.metrics.log_loss), metric(candidate.metrics.calibration_error),
    ]),
  ];
  const markdown = [
    "### Moneyball production archive-only chronological holdout benchmark",
    "",
    "- Archive fixtures in D1: **" + archiveFixtures + "**",
    "- Completed archive results: **" + archiveResults + "**",
    "- Stratified target fixtures across 2025+: **" + targets.length + "**",
    "- Target kickoff range: **" + firstDate + "** to **" + lastDate + "**",
    "- Archive rows loaded for chronological filtering: **" + archiveRows.length + "**",
    "- Development period: **" + developmentTargets.length + "** earliest targets, through " + (developmentTargets[developmentTargets.length - 1]?.kickoff_at ?? "n/a"),
    "- Validation period: **" + validationTargets.length + "** middle targets, from " + (validationTargets[0]?.kickoff_at ?? "n/a") + " to " + (validationTargets[validationTargets.length - 1]?.kickoff_at ?? "n/a"),
    "- Untouched final holdout: **" + holdoutTargets.length + "** latest targets, from " + (holdoutTargets[0]?.kickoff_at ?? "n/a"),
    "- No owner/user tables are read; each target history is strictly before its kickoff.",
    "",
    "#### Development (earliest 60%; choose candidate here)",
    ...markdownTable(modelRows(development)),
    "",
    "#### Validation (middle 20%; check stability)",
    ...markdownTable(modelRows(validation)),
    "",
    "#### Final holdout (latest 20%; untouched)",
    ...markdownTable(modelRows(holdout)),
    "",
    "#### Full sample (descriptive only)",
    ...markdownTable(modelRows(fullComparison)),
    "",
    "#### Temperature calibration — development grid (select on log loss)",
    ...markdownTable(calibrationTable(development)),
    "",
    "#### Temperature calibration — validation grid",
    ...markdownTable(calibrationTable(validation)),
    "",
    "#### Temperature calibration — untouched final holdout grid",
    ...markdownTable(calibrationTable(holdout)),
    "",
    "Development-selected temperature by lowest log loss (Brier tie-break): **T=" + (developmentBestCalibration?.temperature ?? "none") + "**.",
    "Selected temperature on validation: " + (selectedCalibrationValidation
      ? "accuracy " + percentage(selectedCalibrationValidation.metrics.accuracy_percent) + ", Brier " + metric(selectedCalibrationValidation.metrics.brier_score) + ", log loss " + metric(selectedCalibrationValidation.metrics.log_loss) + ", ECE " + metric(selectedCalibrationValidation.metrics.calibration_error)
      : "no matching candidate") + ".",
    "Selected temperature on final holdout: " + (selectedCalibrationHoldout
      ? "accuracy " + percentage(selectedCalibrationHoldout.metrics.accuracy_percent) + ", Brier " + metric(selectedCalibrationHoldout.metrics.brier_score) + ", log loss " + metric(selectedCalibrationHoldout.metrics.log_loss) + ", ECE " + metric(selectedCalibrationHoldout.metrics.calibration_error)
      : "no matching candidate") + ".",
    "Temperature changes only the 1X2 probabilities and derived Double Chance; goal-market probabilities are held unchanged. The live scanner does not pass this option.",
    "",
    "#### Coupon-relevant one-pick shortlist (pre-odds and pre-EV)",
    "For every fixture, choose the highest-probability 1X2, Double Chance or GOALS selection strictly above 65%, matching the generator's one-pick-per-match probability-first deduplication. Because the archive contains no historic bookmaker prices, this is a shortlist hit-rate diagnostic before fresh-odds and EV>=+3% filters, not actual coupon ROI.",
    ...markdownTable(couponShortlistTable(development)),
    "",
    "#### Coupon shortlist — validation",
    ...markdownTable(couponShortlistTable(validation)),
    "",
    "#### Coupon shortlist — untouched final holdout",
    ...markdownTable(couponShortlistTable(holdout)),
    "",
    "Development-selected shortlist recency by highest hit rate (minimum 30 shortlisted picks; Brier tie-break): **" + (developmentBestCouponRecency?.half_life_days ?? "none") + " days**.",
    "Selected recency validation: " + (selectedCouponRecencyValidation ? "N " + selectedCouponRecencyValidation.metrics.shortlisted_fixtures + ", coverage " + percentage(selectedCouponRecencyValidation.metrics.coverage_percent) + ", hit rate " + percentage(selectedCouponRecencyValidation.metrics.accuracy_percent) + ", Brier " + metric(selectedCouponRecencyValidation.metrics.brier_score) : "none") + ".",
    "Selected recency final holdout: " + (selectedCouponRecencyHoldout ? "N " + selectedCouponRecencyHoldout.metrics.shortlisted_fixtures + ", coverage " + percentage(selectedCouponRecencyHoldout.metrics.coverage_percent) + ", hit rate " + percentage(selectedCouponRecencyHoldout.metrics.accuracy_percent) + ", Brier " + metric(selectedCouponRecencyHoldout.metrics.brier_score) : "none") + ".",
    "Development-selected ELO shortlist weight: " + (developmentBestCouponElo?.blend_weight ?? "none") + ". Validation hit rate: " + percentage(selectedCouponEloValidation?.metrics.accuracy_percent ?? null) + "; final holdout hit rate: " + percentage(selectedCouponEloHoldout?.metrics.accuracy_percent ?? null) + ".",
    "",
    "#### Chronological league-Elo blend",
    "Elo uses K=20, home advantage=60 points, and only same-league results strictly before target kickoff; at least 3 prior league results per club are required.",
    "Development-selected blend weight by highest accuracy (Brier tie-break): **" + (developmentBestElo?.blend_weight ?? "none") + "**.",
    "Validation at selected weight: " + (selectedEloValidation ? "N " + selectedEloValidation.paired_fixtures + ", accuracy " + percentage(selectedEloValidation.metrics.accuracy_percent) + ", Brier " + metric(selectedEloValidation.metrics.brier_score) + ", log loss " + metric(selectedEloValidation.metrics.log_loss) + ", ECE " + metric(selectedEloValidation.metrics.calibration_error) : "no eligible candidate") + ".",
    "Final holdout at selected weight: " + (selectedEloHoldout ? "N " + selectedEloHoldout.paired_fixtures + ", accuracy " + percentage(selectedEloHoldout.metrics.accuracy_percent) + ", Brier " + metric(selectedEloHoldout.metrics.brier_score) + ", log loss " + metric(selectedEloHoldout.metrics.log_loss) + ", ECE " + metric(selectedEloHoldout.metrics.calibration_error) : "no eligible candidate") + ".",
    "Elo adjusts only the decisive 1X vs 2 split while preserving the Poisson draw rate; the live scanner does not pass this option.",
    "",
    "Candidate rho/half-life/temperature values are fixed before the holdout. Positive Brier/log-loss improvement means lower error; accuracy alone is not sufficient for adoption.",
    "Development-selected recency half-life by lowest Brier: **" + (developmentBestRecency?.half_life_days ?? "none") + " days**.",
    "Selected candidate on validation: " + (selectedRecencyValidation
      ? "accuracy " + percentage(selectedRecencyValidation.metrics.accuracy_percent) + ", Brier " + metric(selectedRecencyValidation.metrics.brier_score) + ", log loss " + metric(selectedRecencyValidation.metrics.log_loss) + ", ECE " + metric(selectedRecencyValidation.metrics.calibration_error)
      : "no matching candidate") + ".",
    "Selected recency candidate on final holdout: " + (selectedRecencyHoldout
      ? "accuracy " + percentage(selectedRecencyHoldout.metrics.accuracy_percent) + ", Brier " + metric(selectedRecencyHoldout.metrics.brier_score) + ", log loss " + metric(selectedRecencyHoldout.metrics.log_loss) + ", ECE " + metric(selectedRecencyHoldout.metrics.calibration_error)
      : "no matching candidate") + ".",
    "Development-selected league shrinkage prior: " + (developmentBestLeagueStrength?.venue_shrinkage_matches ?? "none") + ".",
    "Selected league-adjusted candidate on validation: " + (selectedLeagueValidation
      ? "accuracy " + percentage(selectedLeagueValidation.metrics.accuracy_percent) + ", Brier " + metric(selectedLeagueValidation.metrics.brier_score) + ", log loss " + metric(selectedLeagueValidation.metrics.log_loss) + ", ECE " + metric(selectedLeagueValidation.metrics.calibration_error)
      : "no matching candidate / insufficient same-league history") + ".",
    "Selected league-adjusted candidate on final holdout: " + (selectedLeagueHoldout
      ? "accuracy " + percentage(selectedLeagueHoldout.metrics.accuracy_percent) + ", Brier " + metric(selectedLeagueHoldout.metrics.brier_score) + ", log loss " + metric(selectedLeagueHoldout.metrics.log_loss) + ", ECE " + metric(selectedLeagueHoldout.metrics.calibration_error)
      : "no matching candidate / insufficient same-league history") + ".",
    "Do not switch the live scanner unless improvements persist on the final holdout with adequate paired sample size and calibration.",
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
      league_strength_comparison: development.league_strength_comparison,
      probability_calibration_candidates: development.probability_calibration_comparison.candidates,
      selected_probability_temperature: developmentBestCalibration?.temperature ?? null,
      elo_blend_comparison: development.elo_blend_comparison,
      selected_elo_blend_weight: developmentBestElo?.blend_weight ?? null,
      coupon_shortlist_comparison: development.coupon_shortlist_comparison,
      selected_coupon_recency_half_life_days: developmentBestCouponRecency?.half_life_days ?? null,
      selected_coupon_elo_blend_weight: developmentBestCouponElo?.blend_weight ?? null,
      selected_recency_half_life_days: developmentBestRecency?.half_life_days ?? null,
      selected_league_shrinkage_prior: developmentBestLeagueStrength?.venue_shrinkage_matches ?? null,
    },
    validation: {
      targets: validationTargets.length,
      start: validationTargets[0]?.kickoff_at,
      end: validationTargets[validationTargets.length - 1]?.kickoff_at,
      history_80: validation.history_80,
      recency_candidates: validation.recency_weighting_comparison.candidates,
      dixon_coles_baseline: validation.dixon_coles_comparison.baseline_independent_poisson_80,
      dixon_coles_candidates: validation.dixon_coles_comparison.candidates,
      league_strength_comparison: validation.league_strength_comparison,
      selected_recency_candidate: selectedRecencyValidation,
      selected_league_candidate: selectedLeagueValidation,
      selected_probability_temperature_candidate: selectedCalibrationValidation,
      probability_calibration_candidates: validation.probability_calibration_comparison.candidates,
      elo_blend_comparison: validation.elo_blend_comparison,
      selected_elo_candidate: selectedEloValidation,
      coupon_shortlist_comparison: validation.coupon_shortlist_comparison,
      selected_coupon_recency_candidate: selectedCouponRecencyValidation,
      selected_coupon_elo_candidate: selectedCouponEloValidation,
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
      league_strength_comparison: holdout.league_strength_comparison,
      selected_recency_candidate: selectedRecencyHoldout,
      selected_league_candidate: selectedLeagueHoldout,
      selected_probability_temperature_candidate: selectedCalibrationHoldout,
      probability_calibration_candidates: holdout.probability_calibration_comparison.candidates,
      elo_blend_comparison: holdout.elo_blend_comparison,
      selected_elo_candidate: selectedEloHoldout,
      coupon_shortlist_comparison: holdout.coupon_shortlist_comparison,
      selected_coupon_recency_candidate: selectedCouponRecencyHoldout,
      selected_coupon_elo_candidate: selectedCouponEloHoldout,
    },
    full_sample: {
      history_10: fullComparison.history_10,
      history_80: fullComparison.history_80,
      recency_candidates: fullComparison.recency_weighting_comparison.candidates,
      league_strength_comparison: fullComparison.league_strength_comparison,
      probability_calibration_candidates: fullComparison.probability_calibration_comparison.candidates,
      elo_blend_comparison: fullComparison.elo_blend_comparison,
      coupon_shortlist_comparison: fullComparison.coupon_shortlist_comparison,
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
