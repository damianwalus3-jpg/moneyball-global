import { MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES } from "../../src/lib/european-history-policy";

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
 * Classifies the first failed gate in the exact order used by the production
 * scanner. Model quality and bookmaker availability remain separate signals.
 */
export function classifyD1ScanMarketDecision(
  input: D1ScanMarketDecisionInput,
): D1ScanMarketRejectionReason | null {
  if (input.probability == null || !Number.isFinite(input.probability)) {
    return "MODEL_NOT_CALCULATED";
  }
  if (!Number.isFinite(input.homeMatches) || !Number.isFinite(input.awayMatches) ||
      Math.min(input.homeMatches, input.awayMatches) < MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES ||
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
      input.expectedValuePercent + Number.EPSILON < 3) {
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


export interface OddsFallbackModelPick {
  market: unknown;
  selection: unknown;
  probability: unknown;
}

/**
 * Select real Poisson markets whose prices can be queried from the current
 * soccer odds providers. Pricing discovery is deliberately independent of the
 * coupon probability floor: a 54% 1X2 outcome may still need a displayed live
 * quote/EV, although it remains ineligible for a coupon under the 65% gate.
 */
export function selectOddsFallbackModelPicks<T extends OddsFallbackModelPick>(
  picks: readonly T[],
): T[] {
  return picks.filter(pick => {
    const market = String(pick.market ?? "").trim().toUpperCase();
    const selection = String(pick.selection ?? "").trim().toUpperCase();
    const probability = Number(pick.probability);
    return Number.isFinite(probability) && probability > 0 && probability <= 100 &&
      selection.length > 0 && selection !== "—" &&
      (market === "1X2" || market === "DOUBLE_CHANCE" || market === "GOALS");
  });
}
