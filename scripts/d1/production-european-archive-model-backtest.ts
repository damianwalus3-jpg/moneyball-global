import { appendFile, readFile } from "node:fs/promises";
import {
  evaluateEuropeanArchiveHistoryDepthBacktest,
  evaluateEuropeanArchiveHistoryWindowSensitivity,
  type EuropeanArchiveBacktestTarget,
} from "../../server/utils/d1-poisson-archive-backtest";
import type { HistoricalMatchRow } from "../../server/utils/d1-prediction-engine";
import { parseEuropeanArchiveBenchmarkRows } from "./european-archive-benchmark-parser";
import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";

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
  const rawTargets = parseTargets(resultSets[1] ?? []);
  const targets = rawTargets.filter((target) => isGeographicEuropeCountry(target.country));
  const rawArchiveRows = parseEuropeanArchiveBenchmarkRows(resultSets[2] ?? []);
  const archiveRows = rawArchiveRows.filter((row) => isGeographicEuropeCountry(row.country));
  console.log("Geographic Europe scope audit:", JSON.stringify({
    raw_target_rows: resultSets[1]?.length ?? 0,
    parsed_target_rows: rawTargets.length,
    european_target_rows: targets.length,
    excluded_non_european_target_rows: rawTargets.length - targets.length,
    raw_archive_rows: resultSets[2]?.length ?? 0,
    parsed_archive_rows: rawArchiveRows.length,
    european_archive_rows: archiveRows.length,
    excluded_non_european_archive_rows: rawArchiveRows.length - archiveRows.length,
  }));
  const archiveRowsWithXg = archiveRows.filter((row) =>
    row.home_expected_goals != null && row.away_expected_goals != null
  ).length;
  if (!archiveResults || !targets.length || !archiveRows.length) {
    throw new Error("Production archive benchmark data is insufficient: counts=" +
      JSON.stringify({ archiveFixtures, archiveResults, targets: targets.length, archiveRows: archiveRows.length }) +
      "; parsed_result_sets=" + JSON.stringify(debugSets.map(({ index, length, first_row_keys }) => ({ index, length, first_row_keys }))));
  }

  // This is a public-archive-only benchmark. Every target receives the same
  // shared archive rows; the evaluator applies country and strict kickoff
  // cutoffs separately per target. No owner tables or user history are read.
  const makeComparison = (
    subset: EuropeanArchiveBacktestTarget[],
    includeCouponHistoryQuality = false,
  ) => {
    const historyByTarget = new Map<number, HistoricalMatchRow[]>(
      subset.map((target) => [target.fixture_id, archiveRows]),
    );
    return evaluateEuropeanArchiveHistoryDepthBacktest(subset, historyByTarget, {
      includeLeagueStrength: true,
      includeElo: true,
      includeCouponHistoryQuality,
    });
  };
  const orderedTargets = [...targets].sort((a, b) =>
    Date.parse(a.kickoff_at) - Date.parse(b.kickoff_at) || a.fixture_id - b.fixture_id);
  const fullComparison = makeComparison(orderedTargets, true);
  const historyByTarget = new Map<number, HistoricalMatchRow[]>(
    orderedTargets.map((target) => [target.fixture_id, archiveRows]),
  );
  const historyWindowSensitivity = evaluateEuropeanArchiveHistoryWindowSensitivity(
    orderedTargets,
    historyByTarget,
  );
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
  const couponModels = (comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>) => [
    {
      model_id: "equal_weighted_80",
      label: "Poisson równa waga · 80",
      metrics: comparison.coupon_selection_comparison.baseline.overall,
    },
    ...comparison.coupon_selection_comparison.candidates.map((candidate) => ({
      model_id: "recency_" + candidate.half_life_days + "d",
      label: "Poisson świeżość · " + candidate.half_life_days + " dni",
      metrics: candidate.metrics.overall,
    })),
  ];
  const selectedCouponModelOnDevelopment = couponModels(development)
    .filter((candidate) => candidate.metrics.eligible_picks >= 30 &&
      candidate.metrics.hit_rate_percent != null && candidate.metrics.brier_score != null)
    .sort((a, b) =>
      (b.metrics.hit_rate_percent ?? -Infinity) - (a.metrics.hit_rate_percent ?? -Infinity) ||
      (a.metrics.brier_score ?? Infinity) - (b.metrics.brier_score ?? Infinity) ||
      b.metrics.coverage_percent - a.metrics.coverage_percent)[0] ?? null;
  const couponModelById = (
    comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>,
    modelId: string | null,
  ) => {
    if (!modelId) return null;
    return couponModels(comparison).find((candidate) => candidate.model_id === modelId) ?? null;
  };
  const selectedCouponValidation = couponModelById(validation, selectedCouponModelOnDevelopment?.model_id ?? null);
  const selectedCouponHoldout = couponModelById(holdout, selectedCouponModelOnDevelopment?.model_id ?? null);
  const couponPackageThresholdSweep = fullComparison.coupon_package_threshold_sweep;
  const balancedMega = fullComparison.coupon_package_comparison.balanced_allocation;
  const rankPartitionSweep = fullComparison.coupon_package_comparison.rank_partition_sweep;
  const portfolioCell = (value: typeof rankPartitionSweep.candidates[number]["development"]["candidate_portfolio"]) =>
    value.days === 0
      ? "—"
      : value.days_with_at_least_one_win + "/" + value.days + " dni (" +
        percentage(value.at_least_one_win_day_rate_percent) + "), " +
        (value.mean_wins_per_day == null ? "—" : value.mean_wins_per_day.toFixed(3)) + " wygrane/dzień";
  const portfolioDelta = (
    candidate: typeof rankPartitionSweep.candidates[number]["development"]["candidate_portfolio"],
    baseline: typeof rankPartitionSweep.candidates[number]["development"]["baseline_portfolio"],
  ) => candidate.at_least_one_win_day_rate_percent == null ||
       baseline.at_least_one_win_day_rate_percent == null
      ? "—"
      : (candidate.at_least_one_win_day_rate_percent - baseline.at_least_one_win_day_rate_percent).toFixed(1) + " pp";
  const rankPartitionTable = () => {
    const cell = (value: typeof rankPartitionSweep.candidates[number]["development"]["candidate"]) =>
      value.packages === 0
        ? "—"
        : value.wins + "/" + value.packages + " (" + percentage(value.hit_rate_percent) + ")";
    return [
      "#### MEGA — alternatywne podziały oceniane po wyniku całej pary kuponów",
      "- Testujemy wszystkie 9 alternatywnych podziałów pozycji 1–6 na dwie trójki; historyczne 1–3 / 4–6 jest baseline i nie jest kandydatem.",
      "- Wariant jest wybierany wyłącznie na development według odsetka dni, w których przynajmniej jeden z dwóch MEGA trafił; średnia liczba wygranych MEGA/dzień jest tie-breakiem. Następnie układ zostaje zamrożony na validation i untouched holdout.",
      "",
      "| Pozycje w pierwszym MEGA | MEGA trafione/N — development | Dni z >=1 wygranym MEGA — development |",
      "|---|---:|---:|",
      ...rankPartitionSweep.candidates.map((candidate) =>
        "| " + candidate.first_coupon_ranks.map((rank) => rank + 1).join(", ") +
        " | " + cell(candidate.development.candidate) +
        " | " + portfolioCell(candidate.development.candidate_portfolio) + " |"),
      "",
      "Wybrany na development: **" + (rankPartitionSweep.selected_first_coupon_ranks
        ? rankPartitionSweep.selected_first_coupon_ranks.map((rank) => rank + 1).join(", ")
        : "brak — żadna alternatywa nie poprawiła dziennej skuteczności development") + "**.",
      "Development — dni z co najmniej jednym wygranym MEGA: baseline " +
        portfolioCell(rankPartitionSweep.selected_development?.baseline_portfolio ?? rankPartitionSweep.candidates[0]!.development.baseline_portfolio) +
        "; kandydat " + portfolioCell(rankPartitionSweep.selected_development?.candidate_portfolio ?? rankPartitionSweep.candidates[0]!.development.baseline_portfolio) +
        "; Δ " + (rankPartitionSweep.selected_development
          ? portfolioDelta(rankPartitionSweep.selected_development.candidate_portfolio,rankPartitionSweep.selected_development.baseline_portfolio)
          : "—") + ".",
      "Validation — dni z co najmniej jednym wygranym MEGA: " + (rankPartitionSweep.validation
        ? "baseline " + portfolioCell(rankPartitionSweep.validation.baseline_portfolio) +
          "; kandydat " + portfolioCell(rankPartitionSweep.validation.candidate_portfolio) +
          "; Δ " + (rankPartitionSweep.validation.at_least_one_win_day_rate_change_percentage_points == null
            ? "—" : rankPartitionSweep.validation.at_least_one_win_day_rate_change_percentage_points.toFixed(1) + " pp")
        : "brak wybranego wariantu") + ".",
      "Untouched holdout — dni z co najmniej jednym wygranym MEGA: " + (rankPartitionSweep.holdout
        ? "baseline " + portfolioCell(rankPartitionSweep.holdout.baseline_portfolio) +
          "; kandydat " + portfolioCell(rankPartitionSweep.holdout.candidate_portfolio) +
          "; Δ " + (rankPartitionSweep.holdout.at_least_one_win_day_rate_change_percentage_points == null
            ? "—" : rankPartitionSweep.holdout.at_least_one_win_day_rate_change_percentage_points.toFixed(1) + " pp")
        : "brak wybranego wariantu") + ".",
      "Validation kupony osobno: " + (rankPartitionSweep.validation
        ? "baseline " + cell(rankPartitionSweep.validation.baseline) +
          ", kandydat " + cell(rankPartitionSweep.validation.candidate) +
          ", Δ " + (rankPartitionSweep.validation.hit_rate_change_percentage_points == null ? "—" : rankPartitionSweep.validation.hit_rate_change_percentage_points.toFixed(1) + " pp")
        : "brak wybranego wariantu") + ".",
      "Holdout kupony osobno: " + (rankPartitionSweep.holdout
        ? "baseline " + cell(rankPartitionSweep.holdout.baseline) +
          ", kandydat " + cell(rankPartitionSweep.holdout.candidate) +
          ", Δ " + (rankPartitionSweep.holdout.hit_rate_change_percentage_points == null ? "—" : rankPartitionSweep.holdout.hit_rate_change_percentage_points.toFixed(1) + " pp")
        : "brak wybranego wariantu") + ".",
      "Promotion gate: **" + (rankPartitionSweep.promotion_gate_passed ? "PASS" : "NOT PASSED") +
        "** — " + rankPartitionSweep.promotion_gate_reason,
      "",
    ];
  };
  const balancedMegaTable = () => {
    const rows = [
      ["Development", balancedMega.development, balancedMega.eligible_package_days.development],
      ["Validation", balancedMega.validation, balancedMega.eligible_package_days.validation],
      ["Untouched holdout", balancedMega.holdout, balancedMega.eligible_package_days.holdout],
    ] as const;
    const metricCell = (value: typeof balancedMega.development.baseline) =>
      value.packages === 0
        ? "—"
        : value.wins + "/" + value.packages + " (" + percentage(value.hit_rate_percent) +
          ", Brier " + metric(value.brier_score) + ")";
    return [
      "#### MEGA — wyrównany podział prawdopodobieństwa dwóch kuponów",
      "- Najpierw rezerwujemy 3 MAIN, a następnie bierzemy dokładnie te same 6 najwyższych pozostałych meczów co baseline.",
      "- Kandydat nie zmienia typów ani nie dobiera słabszych spotkań: rozdziela tylko sześć zdarzeń między dwa MEGA, maksymalizując równowagę iloczynów prawdopodobieństw obu kuponów.",
      "- Zestawienie liczy zarówno trafność pojedynczego pełnego kuponu, jak i dzienny portfel dwóch MEGA (czy przynajmniej jeden z dwóch kuponów trafił). Nie zakłada niezależności między kuponami.",
      "",
      "| Okres | Dni z pełną podażą | Kupony | Baseline: wygrane / N | Wyrównany: wygrane / N | Baseline: dni z >=1 MEGA | Wyrównany: dni z >=1 MEGA | Δ dni | Zmiana trafności kuponu | Poprawa Brier |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
      ...rows.map(([label, block, eligibleDays]) =>
        "| " + label + " | " + eligibleDays + " | " + block.paired_packages +
        " | " + metricCell(block.baseline) +
        " | " + metricCell(block.candidate) +
        " | " + portfolioCell(block.baseline_portfolio) +
        " | " + portfolioCell(block.candidate_portfolio) +
        " | " + (block.at_least_one_win_day_rate_change_percentage_points == null ? "—" : block.at_least_one_win_day_rate_change_percentage_points.toFixed(1) + " pp") +
        " | " + (block.hit_rate_change_percentage_points == null ? "—" : block.hit_rate_change_percentage_points.toFixed(1) + " pp") +
        " | " + metric(block.brier_improvement) + " |"),
      "",
      "Promotion gate: **" + (balancedMega.promotion_gate_passed ? "PASS" : "NOT PASSED") +
        "** — " + balancedMega.promotion_gate_reason,
      "",
      "Ten test sprawdza skuteczność prognoz, nie ROI. Historyczne archiwum nie zawiera zamrożonych kursów, dlatego EV >= +3%, świeżość kursów i realne rozliczenie muszą pozostać niezależnymi bramkami produkcyjnymi.",
      "",
    ];
  };
  const softMegaSweep = fullComparison.coupon_package_comparison.soft_diversification_sweep;
  const softMegaMetric = (value: typeof softMegaSweep.candidates[number]["development"]["candidate"]) =>
    value.packages === 0
      ? "—"
      : value.wins + "/" + value.packages + " (" + percentage(value.hit_rate_percent) + ", Brier " + metric(value.brier_score) + ")";
  const softMegaTable = () => [
    "#### MEGA — miękka dywersyfikacja z limitem utraty prawdopodobieństwa",
    "- Najpierw rezerwujemy 3 MAIN. Dla MEGA wybieramy inne ligi tylko wtedy, gdy ich P jest nie niższe niż najlepszy dostępny typ minus ustalony margines.",
    "- Margines jest wybierany wyłącznie na development: trafność, potem Brier. Ten sam wybrany margines jest sprawdzany na validation i nietkniętym holdoucie.",
    "",
    "| Maksymalny spadek P | Development baseline | Development kandydat | Zmiana trafności | Poprawa Brier |",
    "|---:|---:|---:|---:|---:|",
    ...softMegaSweep.candidates.map((row) =>
      "| " + row.max_probability_drop_percentage_points + " pp | " +
      softMegaMetric(row.development.baseline) + " | " +
      softMegaMetric(row.development.candidate) + " | " +
      (row.development.hit_rate_change_percentage_points == null ? "—" : row.development.hit_rate_change_percentage_points.toFixed(1) + " pp") + " | " +
      metric(row.development.brier_improvement) + " |"),
    "",
    "Wybrany na development: **" + (softMegaSweep.selected_max_probability_drop_percentage_points == null
      ? "brak — za mała próba"
      : softMegaSweep.selected_max_probability_drop_percentage_points + " pp") + "**.",
    "Validation: " + (softMegaSweep.validation
      ? "N=" + softMegaSweep.validation.paired_packages +
        ", baseline " + softMegaMetric(softMegaSweep.validation.baseline) +
        ", kandydat " + softMegaMetric(softMegaSweep.validation.candidate) +
        ", zmiana " + (softMegaSweep.validation.hit_rate_change_percentage_points == null ? "—" : softMegaSweep.validation.hit_rate_change_percentage_points.toFixed(1) + " pp")
      : "brak wybranego wariantu") + ".",
    "Untouched holdout: " + (softMegaSweep.holdout
      ? "N=" + softMegaSweep.holdout.paired_packages +
        ", baseline " + softMegaMetric(softMegaSweep.holdout.baseline) +
        ", kandydat " + softMegaMetric(softMegaSweep.holdout.candidate) +
        ", zmiana " + (softMegaSweep.holdout.hit_rate_change_percentage_points == null ? "—" : softMegaSweep.holdout.hit_rate_change_percentage_points.toFixed(1) + " pp")
      : "brak wybranego wariantu") + ".",
    "Promotion gate: **" + (softMegaSweep.promotion_gate_passed ? "PASS" : "NOT PASSED") + "** — " + softMegaSweep.promotion_gate_reason,
    "",
    "To nadal test prognoz, nie historycznych kursów: przed jakąkolwiek zmianą live wymagane jest osobne sprawdzenie świeżych kursów, EV >= +3% i rzeczywistego zapisu kuponów.",
  ];
  const couponPackageThresholdTable = () => [
    "| Minimalny próg P | Dni z 9 unikalnymi meczami | Development | Validation | Nietknięty holdout |",
    "|---:|---:|---:|---:|---:|",
    ...couponPackageThresholdSweep.map((row) => {
      const cell = (value: typeof row.development) => value.packages === 0
        ? "—"
        : value.wins + "/" + value.packages + " (" + percentage(value.hit_rate_percent) + ")";
      return "| >" + row.threshold_probability_percent + "% | " +
        row.days_with_nine_eligible_picks + "/" + row.eligible_days + " | " +
        cell(row.development) + " | " + cell(row.validation) + " | " + cell(row.holdout) + " |";
    }),
  ];

  const couponSelectionTable = (comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>) => {
    const groups = [
      { key: "overall" as const, label: "Wszystkie rynki — maksymalnie jeden typ na mecz" },
      { key: "1X2" as const, label: "Rynek 1X2" },
      { key: "DOUBLE_CHANCE" as const, label: "Double Chance" },
      { key: "GOALS" as const, label: "Rynki goli" },
    ];
    const models = [
      {
        label: "Poisson równa waga · 80",
        metrics: comparison.coupon_selection_comparison.baseline,
      },
      ...comparison.coupon_selection_comparison.candidates.map((candidate) => ({
        label: "Świeżość · " + candidate.half_life_days + " dni",
        metrics: candidate.metrics,
      })),
    ];
    const metricFor = (value: typeof models[number]["metrics"], key: typeof groups[number]["key"]) =>
      key === "overall" ? value.overall : value.markets[key];
    return groups.flatMap((group) => [
      "##### " + group.label,
      "| Model | Typy >65% | Wygrane | Trafność | Pokrycie | Śr. P | Brier |",
      "|---|---:|---:|---:|---:|---:|---:|",
      ...models.map((model) => {
        const value = metricFor(model.metrics, group.key);
        return "| " + model.label + " | " + value.eligible_picks + " | " + value.wins + " | " +
          percentage(value.hit_rate_percent) + " | " + percentage(value.coverage_percent) + " | " +
          percentage(value.mean_probability_percent) + " | " + metric(value.brier_score) + " |";
      }),
      "",
    ]);
  };
  const couponPromotionGate = (() => {
    const baselineValidation = couponModelById(validation, "recency_730d")?.metrics ?? null;
    const baselineHoldout = couponModelById(holdout, "recency_730d")?.metrics ?? null;
    const candidateValidation = selectedCouponValidation?.metrics ?? null;
    const candidateHoldout = selectedCouponHoldout?.metrics ?? null;
    if (!selectedCouponModelOnDevelopment || !baselineValidation || !baselineHoldout ||
        !candidateValidation || !candidateHoldout ||
        candidateValidation.eligible_picks < 30 || candidateHoldout.eligible_picks < 30 ||
        candidateValidation.hit_rate_percent == null || candidateHoldout.hit_rate_percent == null ||
        baselineValidation.hit_rate_percent == null || baselineHoldout.hit_rate_percent == null ||
        candidateValidation.brier_score == null || candidateHoldout.brier_score == null ||
        baselineValidation.brier_score == null || baselineHoldout.brier_score == null) {
      return { eligible: false, reason: "Za mało kwalifikujących się typów (>65%) w development/validation/final holdout, by bezpiecznie zmieniać live." };
    }
    const improvesHitRate = candidateValidation.hit_rate_percent > baselineValidation.hit_rate_percent &&
      candidateHoldout.hit_rate_percent > baselineHoldout.hit_rate_percent;
    const brierSafe = candidateValidation.brier_score <= baselineValidation.brier_score + 0.01 &&
      candidateHoldout.brier_score <= baselineHoldout.brier_score + 0.01;
    return {
      eligible: selectedCouponModelOnDevelopment.model_id !== "recency_730d" && improvesHitRate && brierSafe,
      reason: selectedCouponModelOnDevelopment.model_id === "recency_730d"
        ? "Development wybrał aktualny live baseline Poisson 730 dni."
        : !improvesHitRate
          ? "Model wybrany na development nie poprawił trafności względem aktualnego live baseline Poisson 730 dni jednocześnie na validation i nietkniętym holdoucie."
          : !brierSafe
            ? "Model wybrany na development pogorszył Brier o więcej niż 0,01 względem live baseline Poisson 730 dni na validation lub holdoucie."
            : "Model poprawił trafność względem live baseline Poisson 730 dni na validation i holdoucie, zachowując dopuszczalny Brier.",
    };
  })();
  const couponEnhancementModels = (comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>) => {
    const evaluation = comparison.coupon_model_enhancement_comparison;
    return [
      {
        model_id: evaluation.baseline_model_id,
        label: evaluation.baseline_label,
        paired_fixtures: evaluation.paired_fixtures,
        metrics: evaluation.baseline,
        baseline_metrics: evaluation.baseline,
        package_comparison: evaluation.baseline_package_comparison,
        options: { recency_half_life_days: 730, venue_shrinkage_matches: 4 },
      },
      // Keep xG candidates visible in raw comparison output, but exclude them from
      // the one-window automatic promotion selector. xG requires separate multi-window
      // chronological validation before it can ever be considered for live promotion.
      ...evaluation.candidates.filter((candidate) => !candidate.model_id.startsWith("xg_")).map((candidate) => ({
        model_id: candidate.model_id,
        label: candidate.label,
        paired_fixtures: candidate.paired_fixtures,
        metrics: candidate.metrics,
        baseline_metrics: candidate.baseline_metrics,
        package_comparison: candidate.package_comparison,
        options: candidate.options,
      })),
    ];
  };
  const selectedCouponEnhancementOnDevelopment = couponEnhancementModels(development)
    .filter((candidate) => candidate.metrics.overall.eligible_picks >= 30 &&
      candidate.metrics.overall.hit_rate_percent != null &&
      candidate.metrics.overall.brier_score != null)
    .sort((a, b) =>
      (b.metrics.overall.hit_rate_percent ?? -Infinity) - (a.metrics.overall.hit_rate_percent ?? -Infinity) ||
      (a.metrics.overall.brier_score ?? Infinity) - (b.metrics.overall.brier_score ?? Infinity) ||
      b.metrics.overall.coverage_percent - a.metrics.overall.coverage_percent)[0] ?? null;
  const couponEnhancementById = (
    comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>,
    modelId: string | null,
  ) => modelId ? couponEnhancementModels(comparison).find((candidate) => candidate.model_id === modelId) ?? null : null;
  const selectedCouponEnhancementValidation = couponEnhancementById(
    validation, selectedCouponEnhancementOnDevelopment?.model_id ?? null);
  const selectedCouponEnhancementHoldout = couponEnhancementById(
    holdout, selectedCouponEnhancementOnDevelopment?.model_id ?? null);
  const couponEnhancementPromotionGate = (() => {
    const selected = selectedCouponEnhancementOnDevelopment;
    const validationModel = selectedCouponEnhancementValidation;
    const holdoutModel = selectedCouponEnhancementHoldout;
    if (!selected || !validationModel || !holdoutModel ||
        validationModel.metrics.overall.eligible_picks < 30 ||
        holdoutModel.metrics.overall.eligible_picks < 30 ||
        validationModel.baseline_metrics.overall.eligible_picks < 30 ||
        holdoutModel.baseline_metrics.overall.eligible_picks < 30 ||
        validationModel.metrics.overall.hit_rate_percent == null ||
        holdoutModel.metrics.overall.hit_rate_percent == null ||
        validationModel.baseline_metrics.overall.hit_rate_percent == null ||
        holdoutModel.baseline_metrics.overall.hit_rate_percent == null ||
        validationModel.metrics.overall.brier_score == null ||
        holdoutModel.metrics.overall.brier_score == null ||
        validationModel.baseline_metrics.overall.brier_score == null ||
        holdoutModel.baseline_metrics.overall.brier_score == null) {
      return { eligible: false, reason: "Za mało parowanych typów >65% dla kandydata lub live baseline." };
    }
    const improvesHitRate =
      validationModel.metrics.overall.hit_rate_percent > validationModel.baseline_metrics.overall.hit_rate_percent &&
      holdoutModel.metrics.overall.hit_rate_percent > holdoutModel.baseline_metrics.overall.hit_rate_percent;
    const brierSafe =
      validationModel.metrics.overall.brier_score <= validationModel.baseline_metrics.overall.brier_score + 0.01 &&
      holdoutModel.metrics.overall.brier_score <= holdoutModel.baseline_metrics.overall.brier_score + 0.01;
    return {
      eligible: selected.model_id !== "poisson_recency_730d" && improvesHitRate && brierSafe,
      reason: selected.model_id === "poisson_recency_730d"
        ? "Development pozostawił aktualny model produkcyjny bez zmian."
        : !improvesHitRate
          ? "Wybrany wariant nie poprawił trafności jednocześnie na validation i nietkniętym holdoucie."
          : !brierSafe
            ? "Wybrany wariant pogorszył Brier o więcej niż 0,01 na validation lub holdoucie."
            : "Wariant poprawił trafność na validation i holdoucie, zachowując dopuszczalny Brier.",
    };
  })();
  const goalCalibrationModels = (comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>) => {
    const evaluation = comparison.coupon_model_enhancement_comparison;
    return [
      {
        model_id: evaluation.baseline_model_id,
        label: evaluation.baseline_label,
        package_comparison: evaluation.baseline_package_comparison,
        options: { recency_half_life_days: 730, venue_shrinkage_matches: 4 },
      },
      ...evaluation.candidates
        .filter((candidate) => candidate.model_id.startsWith("goal_temperature_"))
        .map((candidate) => ({
          model_id: candidate.model_id,
          label: candidate.label,
          package_comparison: candidate.package_comparison,
          options: candidate.options,
        })),
    ];
  };
  const selectedGoalCalibrationDevelopment = goalCalibrationModels(development)
    .filter((candidate) =>
      candidate.package_comparison.development.paired_packages >= 30 &&
      candidate.package_comparison.development.hit_rate_change_percentage_points != null &&
      candidate.package_comparison.development.hit_rate_change_percentage_points > 0 &&
      candidate.package_comparison.development.brier_improvement != null &&
      candidate.package_comparison.development.brier_improvement >= -0.01
    )
    .sort((left, right) =>
      (right.package_comparison.development.hit_rate_change_percentage_points ?? -Infinity) -
        (left.package_comparison.development.hit_rate_change_percentage_points ?? -Infinity) ||
      (right.package_comparison.development.brier_improvement ?? -Infinity) -
        (left.package_comparison.development.brier_improvement ?? -Infinity) ||
      left.model_id.localeCompare(right.model_id)
    )[0] ?? goalCalibrationModels(development)[0] ?? null;
  const goalCalibrationById = (
    comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>,
    modelId: string | null,
  ) => modelId
    ? goalCalibrationModels(comparison).find((candidate) => candidate.model_id === modelId) ?? null
    : null;
  const selectedGoalCalibrationValidation = goalCalibrationById(
    validation,
    selectedGoalCalibrationDevelopment?.model_id ?? null,
  );
  const selectedGoalCalibrationHoldout = goalCalibrationById(
    holdout,
    selectedGoalCalibrationDevelopment?.model_id ?? null,
  );
  const goalCalibrationPackageGate = (() => {
    const selected = selectedGoalCalibrationDevelopment;
    const validationModel = selectedGoalCalibrationValidation?.package_comparison.validation;
    const holdoutModel = selectedGoalCalibrationHoldout?.package_comparison.holdout;
    if (!selected || !validationModel || !holdoutModel ||
        validationModel.paired_packages < 30 ||
        holdoutModel.paired_packages < 30 ||
        validationModel.hit_rate_change_percentage_points == null ||
        holdoutModel.hit_rate_change_percentage_points == null ||
        validationModel.brier_improvement == null ||
        holdoutModel.brier_improvement == null) {
      return {
        eligible: false,
        reason: "Za mało kompletnych, parowanych kuponów MEGA na walidacji lub nietkniętym holdoucie.",
      };
    }
    const improvesBoth =
      validationModel.hit_rate_change_percentage_points > 0 &&
      holdoutModel.hit_rate_change_percentage_points > 0;
    const brierSafe =
      validationModel.brier_improvement >= -0.01 &&
      holdoutModel.brier_improvement >= -0.01;
    return {
      eligible: selected.model_id !== "poisson_recency_730d" && improvesBoth && brierSafe,
      reason: selected.model_id === "poisson_recency_730d"
        ? "Development nie wskazał kalibracji goli lepszej od live baseline."
        : !improvesBoth
          ? "Wybrana kalibracja nie zwiększyła trafności pełnych kuponów MEGA jednocześnie na validation i holdoucie."
          : !brierSafe
            ? "Kalibracja pogorszyła Brier pełnych kuponów MEGA o więcej niż 0,01 na validation lub holdoucie."
            : "Kalibracja poprawiła pełne kupony MEGA na validation i holdoucie przy bezpiecznym Brier; wymaga jeszcze shadow testu z prawdziwymi kursami.",
    };
  })();
  const goalCalibrationPackageTable = (comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>) => [
    "| Model | Dev: wygrane / N | Dev Δ pp | Val: wygrane / N | Val Δ pp | Holdout: wygrane / N | Holdout Δ pp |",
    "|---|---:|---:|---:|---:|---:|---:|",
    ...goalCalibrationModels(comparison).map((candidate) => {
      const blocks = candidate.package_comparison;
      const render = (block: typeof blocks.development) =>
        (block.candidate.wins + "/" + block.candidate.packages) + " vs " +
        (block.baseline.wins + "/" + block.baseline.packages);
      return "| " + candidate.label +
        " | " + render(blocks.development) +
        " | " + percentage(blocks.development.hit_rate_change_percentage_points) +
        " | " + render(blocks.validation) +
        " | " + percentage(blocks.validation.hit_rate_change_percentage_points) +
        " | " + render(blocks.holdout) +
        " | " + percentage(blocks.holdout.hit_rate_change_percentage_points) + " |";
    }),
  ];

  const couponEnhancementTable = (comparison: ReturnType<typeof evaluateEuropeanArchiveHistoryDepthBacktest>) => [
    "| Model (wszystkie parametry na 730-dniowym live baseline) | Parowane mecze | Typy >65% | Wygrane | Trafność | Pokrycie | Śr. P | Brier |",
    "|---|---:|---:|---:|---:|---:|---:|---:|",
    ...couponEnhancementModels(comparison).map((model) =>
      "| " + model.label + " | " + model.paired_fixtures + " | " + model.metrics.overall.eligible_picks +
      " | " + model.metrics.overall.wins + " | " + percentage(model.metrics.overall.hit_rate_percent) +
      " | " + percentage(model.metrics.overall.coverage_percent) +
      " | " + percentage(model.metrics.overall.mean_probability_percent) +
      " | " + metric(model.metrics.overall.brier_score) + " |"),
  ];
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
    "#### Wpływ rozszerzenia historii EUROPA z 2025 do 2024",
    "- Obie wersje używają tych samych targetów, tego samego modelu Poisson 730 dni, maksymalnie 80 meczów na drużynę, minimum 10 wyników każdej drużyny i ścisłego cutoffu przed kickoffem.",
    "- Wskaźniki jakości liczone są na tych samych sparowanych fixture'ach; oddzielnie raportowane jest dodatkowe pokrycie 2024.",
    "| Okres | Pary | Predykcje 2025 | Predykcje 2024+ | Coverage 2025 | Coverage 2024+ | Acc 2025 | Acc 2024+ | Brier 2025 | Brier 2024+ | Typy kuponowe 2025 / 2024+ |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...([
      ["Development", historyWindowSensitivity.development],
      ["Validation", historyWindowSensitivity.validation],
      ["Untouched holdout", historyWindowSensitivity.holdout],
    ] as const).map(([label, row]) =>
      "| " + label + " | " + row.paired_fixtures + " | " + row.baseline_2025_predictions + " | " +
      row.extended_2024_predictions + " | " + percentage(row.baseline_2025_coverage_percent) + " | " +
      percentage(row.extended_2024_coverage_percent) + " | " +
      percentage(row.baseline_paired_metrics.accuracy_percent) + " | " +
      percentage(row.extended_paired_metrics.accuracy_percent) + " | " +
      metric(row.baseline_paired_metrics.brier_score) + " | " +
      metric(row.extended_paired_metrics.brier_score) + " | " +
      row.baseline_coupon.eligible_picks + " / " + row.extended_coupon.eligible_picks + " |"
    ),
    "- Bramka diagnostyczna 2024: **" + (historyWindowSensitivity.extension_quality_gate_passed ? "PASS" : "NOT PASSED") +
      "** — " + historyWindowSensitivity.gate_reason,
    "- To nie jest test ROI: archiwum publiczne nie zawiera historycznych kursów bukmacherskich.",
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
    "#### Kuponowa pula typów — ścisły próg P > 65%",
    "- Definicja wyniku: maksymalnie jeden najwyższy kwalifikujący się typ na mecz; osobne zestawienia 1X2, Double Chance i GOALS.",
    "- Wariant wybierany wyłącznie na najwcześniejszym development: minimum 30 kwalifikujących się typów, następnie najwyższa trafność, remis rozstrzyga niższy Brier, a potem pokrycie.",
    "",
    "##### Development",
    ...couponSelectionTable(development),
    "##### Validation",
    ...couponSelectionTable(validation),
    "##### Untouched final holdout",
    ...couponSelectionTable(holdout),
    "##### Full sample (descriptive only)",
    ...couponSelectionTable(fullComparison),
    "",
    "#### MEGA — wpływ podniesienia progu P na pełne kupony 3-zdarzeniowe",
    "- Każdy próg najpierw rezerwuje 3 najwyższe unikalne mecze dla MAIN, następnie z pozostałej puli układa 2 kupony MEGA po 3 mecze.",
    "- Wiersze podają liczbę wygranych pełnych kuponów / liczbę zbudowanych kuponów; wygrana wymaga trafienia wszystkich trzech nóg.",
    "- Liczba dni z podażą co najmniej 9 meczów pokazuje, ile dni może faktycznie wyprodukować dwa MEGA bez powtórzeń.",
    "",
    ...couponPackageThresholdTable(),
    "",
    ...balancedMegaTable(),
    ...rankPartitionTable(),
    ...softMegaTable(),
    "",
    "To historyczna analiza prawdopodobieństw. Bez historycznych kursów nie potwierdza EV >= +3%, świeżości kursów ani ROI. Progi pozostają eksperymentalne i nie zmieniają live P>65%.",
    "",
    "Development-selected coupon model: **" + (selectedCouponModelOnDevelopment?.label ?? "none — insufficient sample") + "**.",
    "Selected model on validation: " + (selectedCouponValidation
      ? "N " + selectedCouponValidation.metrics.eligible_picks + ", wins " + selectedCouponValidation.metrics.wins + ", hit rate " + percentage(selectedCouponValidation.metrics.hit_rate_percent) + ", coverage " + percentage(selectedCouponValidation.metrics.coverage_percent) + ", Brier " + metric(selectedCouponValidation.metrics.brier_score)
      : "no matching candidate") + ".",
    "Selected model on untouched final holdout: " + (selectedCouponHoldout
      ? "N " + selectedCouponHoldout.metrics.eligible_picks + ", wins " + selectedCouponHoldout.metrics.wins + ", hit rate " + percentage(selectedCouponHoldout.metrics.hit_rate_percent) + ", coverage " + percentage(selectedCouponHoldout.metrics.coverage_percent) + ", Brier " + metric(selectedCouponHoldout.metrics.brier_score)
      : "no matching candidate") + ".",
    "Live-promotion gate: **" + (couponPromotionGate.eligible ? "PASS" : "NOT PASSED") + "** — " + couponPromotionGate.reason,
    "No historical bookmaker prices are present in this archive. This is a probability-qualified-pick backtest, not a reconstruction of EV >= +3%, exact coupon combinations, odds freshness, yield or ROI.",
    "",
    "#### Kalibracja GOALS — wynik pełnych kuponów MEGA",
    "- Testuje osobną temperaturę BTTS / Over / Under; 1X2 i Double Chance pozostają bez zmian.",
    "- Wariant wybierany na development wyłącznie po wzroście trafności pełnych kuponów MEGA i bez pogorszenia Brier >0,01.",
    "- Porównanie jest parowane na tych samych dniach Europe/Brussels; każdy MEGA musi mieć komplet 3 nóg, dwa kupony wymagają 9 różnych spotkań łącznie z 3 MAIN.",
    "",
    ...goalCalibrationPackageTable(development),
    "",
    "Wybrana temperatura GOALS na development: **" + (selectedGoalCalibrationDevelopment?.label ?? "brak danych") + "**.",
    "Validation Δ: " + percentage(selectedGoalCalibrationValidation?.package_comparison.validation.hit_rate_change_percentage_points ?? null) +
      " pp; Brier improvement " + metric(selectedGoalCalibrationValidation?.package_comparison.validation.brier_improvement ?? null) + ".",
    "Untouched holdout Δ: " + percentage(selectedGoalCalibrationHoldout?.package_comparison.holdout.hit_rate_change_percentage_points ?? null) +
      " pp; Brier improvement " + metric(selectedGoalCalibrationHoldout?.package_comparison.holdout.brier_improvement ?? null) + ".",
    "MEGA calibration promotion gate: **" + (goalCalibrationPackageGate.eligible ? "PASS" : "NOT PASSED") +
      "** — " + goalCalibrationPackageGate.reason,
    "",
    "#### Dodatki do aktualnego modelu kuponowego (Poisson 730 dni)",
    "- Baseline to dokładnie obecny model produkcyjny. Kandydaci dodają Dixon–Coles, kalibrację temperatury albo Elo; każdy jest oceniany na tych samych meczach co swój baseline.",
    "- Wybór wyłącznie na development: minimum 30 kwalifikujących się typów P >65%; ranking trafność, następnie Brier, następnie pokrycie.",
    "- Bramka live: co najmniej 30 typów dla wariantu i baseline na validation oraz holdoucie; wyższa trafność na obu i Brier nie gorszy o więcej niż 0,01.",
    "",
    "##### Development",
    ...couponEnhancementTable(development),
    "##### Validation",
    ...couponEnhancementTable(validation),
    "##### Untouched final holdout",
    ...couponEnhancementTable(holdout),
    "##### Wybrany wariant",
    "Development wybrał: **" + (selectedCouponEnhancementOnDevelopment?.label ?? "brak danych") + "**.",
    "Validation: " + (selectedCouponEnhancementValidation
      ? "N=" + selectedCouponEnhancementValidation.metrics.overall.eligible_picks +
        ", trafność " + percentage(selectedCouponEnhancementValidation.metrics.overall.hit_rate_percent) +
        ", baseline " + percentage(selectedCouponEnhancementValidation.baseline_metrics.overall.hit_rate_percent) +
        ", Brier " + metric(selectedCouponEnhancementValidation.metrics.overall.brier_score) +
        ", baseline Brier " + metric(selectedCouponEnhancementValidation.baseline_metrics.overall.brier_score)
      : "brak parowanego wyniku") + ".",
    "Holdout: " + (selectedCouponEnhancementHoldout
      ? "N=" + selectedCouponEnhancementHoldout.metrics.overall.eligible_picks +
        ", trafność " + percentage(selectedCouponEnhancementHoldout.metrics.overall.hit_rate_percent) +
        ", baseline " + percentage(selectedCouponEnhancementHoldout.baseline_metrics.overall.hit_rate_percent) +
        ", Brier " + metric(selectedCouponEnhancementHoldout.metrics.overall.brier_score) +
        ", baseline Brier " + metric(selectedCouponEnhancementHoldout.baseline_metrics.overall.brier_score)
      : "brak parowanego wyniku") + ".",
    "Enhancement live-promotion gate: **" + (couponEnhancementPromotionGate.eligible ? "PASS" : "NOT PASSED") +
      "** — " + couponEnhancementPromotionGate.reason,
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
    archive_rows_with_complete_xg: archiveRowsWithXg,
    history_window_sensitivity_2025_vs_2024: historyWindowSensitivity,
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
      selected_recency_half_life_days: developmentBestRecency?.half_life_days ?? null,
      coupon_selection_comparison: development.coupon_selection_comparison,
      selected_coupon_model: selectedCouponModelOnDevelopment,
      coupon_live_promotion_gate: couponPromotionGate,
      coupon_model_enhancement_comparison: development.coupon_model_enhancement_comparison,
      selected_coupon_enhancement: selectedCouponEnhancementOnDevelopment,
      coupon_enhancement_live_promotion_gate: couponEnhancementPromotionGate,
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
      coupon_selection_comparison: validation.coupon_selection_comparison,
      selected_coupon_model: selectedCouponValidation,
      coupon_model_enhancement_comparison: validation.coupon_model_enhancement_comparison,
      selected_coupon_enhancement: selectedCouponEnhancementValidation,
      probability_calibration_candidates: validation.probability_calibration_comparison.candidates,
      elo_blend_comparison: validation.elo_blend_comparison,
      selected_elo_candidate: selectedEloValidation,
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
      coupon_selection_comparison: holdout.coupon_selection_comparison,
      selected_coupon_model: selectedCouponHoldout,
      coupon_model_enhancement_comparison: holdout.coupon_model_enhancement_comparison,
      selected_coupon_enhancement: selectedCouponEnhancementHoldout,
      probability_calibration_candidates: holdout.probability_calibration_comparison.candidates,
      elo_blend_comparison: holdout.elo_blend_comparison,
      selected_elo_candidate: selectedEloHoldout,
    },
    full_sample: {
      history_10: fullComparison.history_10,
      history_80: fullComparison.history_80,
      recency_candidates: fullComparison.recency_weighting_comparison.candidates,
      coupon_selection_comparison: fullComparison.coupon_selection_comparison,
      coupon_package_comparison: fullComparison.coupon_package_comparison,
      soft_mega_diversification_sweep: fullComparison.coupon_package_comparison.soft_diversification_sweep,
      coupon_package_threshold_sweep: fullComparison.coupon_package_threshold_sweep,
      coupon_history_quality_sweep: fullComparison.coupon_history_quality_sweep,
      coupon_model_enhancement_comparison: fullComparison.coupon_model_enhancement_comparison,
      league_strength_comparison: fullComparison.league_strength_comparison,
      probability_calibration_candidates: fullComparison.probability_calibration_comparison.candidates,
      elo_blend_comparison: fullComparison.elo_blend_comparison,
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
