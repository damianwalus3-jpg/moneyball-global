export type D1ScanMarketRejectionReason =
  | "MODEL_NOT_CALCULATED"
  | "INSUFFICIENT_HISTORY"
  | "PROBABILITY_BELOW_THRESHOLD"
  | "NO_FRESH_QUOTE"
  | "EV_BELOW_THRESHOLD";

export interface D1ScanMarketDecisionInput {
  probability: number | null;
  homeMatches: number;
  awayMatches: number;
  coveragePercent: number;
  freshQuoteAvailable: boolean;
  expectedValuePercent: number | null;
}

/**
 * Classifies the first failed gate in the same order used by the production
 * scanner. Odds availability and model quality are deliberately separate:
 * a missing price must never be reported as a failed model probability.
 */
export function classifyD1ScanMarketDecision(
  input: D1ScanMarketDecisionInput,
): D1ScanMarketRejectionReason | null {
  if (input.probability == null || !Number.isFinite(input.probability)) {
    return "MODEL_NOT_CALCULATED";
  }
  if (!Number.isFinite(input.homeMatches) || !Number.isFinite(input.awayMatches) ||
      Math.min(input.homeMatches, input.awayMatches) < 4 ||
      !Number.isFinite(input.coveragePercent) || input.coveragePercent < 55) {
    return "INSUFFICIENT_HISTORY";
  }
  if (input.probability <= 65 || input.probability > 100) {
    return "PROBABILITY_BELOW_THRESHOLD";
  }
  if (!input.freshQuoteAvailable) {
    return "NO_FRESH_QUOTE";
  }
  if (input.expectedValuePercent == null || !Number.isFinite(input.expectedValuePercent) ||
      input.expectedValuePercent < 3) {
    return "EV_BELOW_THRESHOLD";
  }
  return null;
}

export type D1ScanMarketRejectionCounts = Record<D1ScanMarketRejectionReason, number>;

export function createD1ScanMarketRejectionCounts(): D1ScanMarketRejectionCounts {
  return {
    MODEL_NOT_CALCULATED: 0,
    INSUFFICIENT_HISTORY: 0,
    PROBABILITY_BELOW_THRESHOLD: 0,
    NO_FRESH_QUOTE: 0,
    EV_BELOW_THRESHOLD: 0,
  };
}
