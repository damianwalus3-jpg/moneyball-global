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
export function hasGlobalBetaModelHistory(input: {
  homeMatches: number;
  awayMatches: number;
  coveragePercent: number;
}): boolean {
  return Number.isSafeInteger(input.homeMatches) &&
    Number.isSafeInteger(input.awayMatches) &&
    input.homeMatches >= 4 &&
    input.awayMatches >= 4 &&
    Number.isFinite(input.coveragePercent) &&
    input.coveragePercent >= 55;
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
