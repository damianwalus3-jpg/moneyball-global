export interface GlobalBetaModelPick {
  probability: unknown;
  selection: unknown;
}

export interface GlobalBetaPredictionRow {
  model_version?: unknown;
  probability?: unknown;
  selection?: unknown;
  data_coverage?: unknown;
  rejection_reason?: unknown;
  decision_status?: unknown;
}

function readCoverage(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string" && value.trim()) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

/** The production model's existing minimum history gate, without using odds. */
export const GLOBAL_BETA_MAX_MATCHES_PER_TEAM = 17;
export const GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES = 10;
export const GLOBAL_BETA_MIN_HISTORY_COVERAGE_PERCENT = 55;

export function hasGlobalBetaModelHistory(input: {
  homeMatches: number;
  awayMatches: number;
  coveragePercent: number;
}): boolean {
  return Number.isSafeInteger(input.homeMatches) &&
    Number.isSafeInteger(input.awayMatches) &&
    input.homeMatches >= GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES &&
    input.awayMatches >= GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES &&
    Number.isFinite(input.coveragePercent) &&
    input.coveragePercent >= GLOBAL_BETA_MIN_HISTORY_COVERAGE_PERCENT;
}

/** Select real model markets only after the same-country history gate has passed. */
export function selectGlobalBetaAnalysisPicks<T extends GlobalBetaModelPick>(
  picks: T[],
  history: { homeMatches: number; awayMatches: number; coveragePercent: number },
): T[] {
  if (!hasGlobalBetaModelHistory(history)) return [];
  return picks.filter(isGlobalBetaModelPick);
}

/** Only an actual finite Poisson market probability is a Global Beta forecast. */
export function isGlobalBetaModelPick(pick: GlobalBetaModelPick): boolean {
  const probability = Number(pick.probability);
  const selection = String(pick.selection ?? "").trim();
  return pick.probability != null &&
    Number.isFinite(probability) &&
    probability >= 0 &&
    probability <= 100 &&
    selection.length > 0 &&
    selection !== "—";
}

/** Legacy placeholder rows from early Global Beta scans are not forecasts. */
export function isGlobalBetaPlaceholderPrediction(row: GlobalBetaPredictionRow): boolean {
  const coverage = readCoverage(row.data_coverage);
  const modelVersion = String(row.model_version ?? "").toUpperCase();
  const isGlobalBeta = modelVersion.includes("GLOBAL_BETA") ||
    coverage["global_analysis_only"] === true ||
    String(coverage["global_analysis_only"] ?? "").toLowerCase() === "true";
  if (!isGlobalBeta) return false;

  const probability = Number(row.probability);
  const selection = String(row.selection ?? "").trim();
  const modelMethod = String(coverage["model_method"] ?? "").toUpperCase();
  // Early Global Beta scans used the betting classifier and saved picks as
  // rejected "no quote" rows. Do not present them as genuine research outputs
  // until a corrected scan rewrites them with the analysis-only disposition.
  const decisionStatus = String(row.decision_status ?? "").trim().toUpperCase();
  const rejectionReason = String(row.rejection_reason ?? "").trim();
  return decisionStatus !== "ANALYSIS_ONLY" ||
    rejectionReason.length > 0 ||
    row.probability == null ||
    !Number.isFinite(probability) ||
    !selection ||
    selection === "—" ||
    modelMethod === "NOT_CALCULATED";
}

/** Global Beta rows are analytical observations, never betting decisions. */
export function globalBetaAnalysisDisposition(): {
  verdict: "ODRZUCONY";
  rejectionReason: null;
  decisionStatus: "ANALYSIS_ONLY";
} {
  return {
    verdict: "ODRZUCONY",
    rejectionReason: null,
    decisionStatus: "ANALYSIS_ONLY",
  };
}

export interface GlobalBetaHistoryCoverageRow {
  country?: unknown;
  competition?: unknown;
  home?: unknown;
  away?: unknown;
  homeMatches: number;
  awayMatches: number;
  coveragePercent: number;
  hasHistory: boolean;
}

export interface GlobalBetaCountryHistoryCoverage {
  country: string;
  fixtures: number;
  fixtures_with_history: number;
  fixtures_without_history: number;
}

/**
 * Aggregate same-country Global Beta evidence gaps without exposing match IDs
 * or mixing countries. These are diagnostics only; they never affect eligibility.
 */
export function summarizeGlobalBetaCountryHistoryCoverage(
  rows: GlobalBetaHistoryCoverageRow[],
): GlobalBetaCountryHistoryCoverage[] {
  const groups = new Map<string, GlobalBetaCountryHistoryCoverage>();
  for (const row of rows) {
    const country = String(row.country ?? "").trim() || "Nieznany kraj";
    const key = country.toLocaleLowerCase("en-US");
    const current = groups.get(key) ?? {
      country,
      fixtures: 0,
      fixtures_with_history: 0,
      fixtures_without_history: 0,
    };
    current.fixtures++;
    if (row.hasHistory) current.fixtures_with_history++;
    else current.fixtures_without_history++;
    groups.set(key, current);
  }
  return [...groups.values()].sort((a, b) =>
    b.fixtures - a.fixtures || a.country.localeCompare(b.country, "en"),
  );
}
