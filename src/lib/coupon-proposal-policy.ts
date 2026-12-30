export type EuropeanCouponProposalType = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA";

export interface EuropeanCouponProposalCandidate {
  predictionId: string;
  matchId: string;
  calibratedProbability: number;
}

export interface EuropeanCouponProposalGroup {
  proposalType: EuropeanCouponProposalType;
  predictionIds: string[];
}

const EUROPEAN_MISSING_QUOTE_REASONS = new Set([
  "Brak świeżego, potwierdzonego kursu bukmacherskiego.",
  "Brak świeżego, potwierdzonego kursu bukmacherskiego dla tego rynku i selekcji.",
]);

/** Retain only rows rejected for a missing fresh exact-market price.
 * A fresh quote with EV below +3% is a value failure, not a missing-odds case.
 */
export function isEuropeanWaitingForFreshQuote(candidate: {
  verdict?: unknown;
  rejection_reason?: unknown;
}): boolean {
  return candidate.verdict === "ODRZUCONY" &&
    EUROPEAN_MISSING_QUOTE_REASONS.has(String(candidate.rejection_reason ?? ""));
}

function bestDistinctCandidates(
  candidates: readonly EuropeanCouponProposalCandidate[],
  minimumProbability: number,
): EuropeanCouponProposalCandidate[] {
  const bestByMatch = new Map<string, EuropeanCouponProposalCandidate>();
  for (const candidate of candidates) {
    const probability = Number(candidate.calibratedProbability);
    if (!candidate.predictionId || !candidate.matchId ||
        !Number.isFinite(probability) || probability <= minimumProbability || probability > 100) continue;
    const previous = bestByMatch.get(candidate.matchId);
    if (!previous || probability > previous.calibratedProbability) {
      bestByMatch.set(candidate.matchId, { ...candidate, calibratedProbability: probability });
    }
  }
  return [...bestByMatch.values()].sort((left, right) =>
    right.calibratedProbability - left.calibratedProbability ||
    left.matchId.localeCompare(right.matchId) ||
    left.predictionId.localeCompare(right.predictionId)
  );
}

/**
 * Builds quote-free analytical proposal groups. This function deliberately
 * has no odds, EV, bookmaker, stake or payout input: missing price data cannot
 * remove a model-qualified candidate from the proposal list.
 */
export function buildEuropeanCouponProposalPlan(
  candidates: readonly EuropeanCouponProposalCandidate[],
): EuropeanCouponProposalGroup[] {
  const standard = bestDistinctCandidates(candidates, 65);
  const groups: EuropeanCouponProposalGroup[] = [];

  for (const candidate of standard.slice(0, 3)) {
    groups.push({ proposalType: "MAIN", predictionIds: [candidate.predictionId] });
  }

  if (standard.length >= 3) {
    groups.push({
      proposalType: "MEGA",
      predictionIds: standard.slice(0, 3).map(candidate => candidate.predictionId),
    });
    groups.push({
      proposalType: "TADZIA",
      predictionIds: standard.slice(0, 3).map(candidate => candidate.predictionId),
    });
  }

  const jackpot = standard.filter(candidate => candidate.calibratedProbability >= 80).slice(0, 3);
  if (jackpot.length === 3) {
    groups.push({
      proposalType: "JACKPOT",
      predictionIds: jackpot.map(candidate => candidate.predictionId),
    });
  }

  return groups;
}


/**
 * Probability-first model coupon tracking. It intentionally creates independent
 * one-leg recommendations rather than combining several probabilities into a
 * lower-probability accumulator. Odds, EV and bookmaker availability are not inputs.
 */
export function buildEuropeanModelTrackingPlan(
  candidates: readonly EuropeanCouponProposalCandidate[],
): EuropeanCouponProposalGroup[] {
  return bestDistinctCandidates(candidates, 65)
    .slice(0, 3)
    .map(candidate => ({
      proposalType: "MAIN" as const,
      predictionIds: [candidate.predictionId],
    }));
}


/** Apply a hard daily limit to unique probability-first single-pick tracking records. */
export function selectEuropeanModelTrackingPredictionIds(
  proposedPredictionIds: readonly string[],
  existingPredictionIds: readonly string[],
  dailyLimit = 3,
): string[] {
  const existing = new Set(existingPredictionIds.filter(Boolean));
  const seen = new Set(existing);
  const remaining = Math.max(0, Math.floor(dailyLimit) - existing.size);
  if (!remaining) return [];
  const selected: string[] = [];
  for (const rawId of proposedPredictionIds) {
    const id = String(rawId ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    selected.push(id);
    if (selected.length >= remaining) break;
  }
  return selected;
}
