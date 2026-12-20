/**
 * Split the six highest-ranked eligible picks into two three-leg MEGA coupons
 * while maximizing the weaker coupon's model-implied hit probability.
 *
 * For independent legs and a fixed set of six fixtures, P(A) * P(B) is
 * constant across every 3+3 partition. Making P(A) and P(B) equal therefore
 * maximizes min(P(A), P(B)), but it does NOT maximize P(A wins OR B wins):
 * by AM-GM, equal products minimize P(A) + P(B), and thus minimize the
 * probability that at least one of the two coupons wins. This is a balancing
 * objective, not an overall portfolio-hit-rate objective; it must only be
 * adopted if chronological out-of-sample package results support it.
 *
 * The search is deliberately limited to the top six picks. It never replaces
 * a higher-ranked prediction with a lower-ranked fixture and never duplicates
 * a fixture. The input must already be sorted by descending model probability.
 */
export function splitBalancedThreeLegCoupons<T extends { probability: number | null }>(
  orderedCandidates: readonly T[],
): T[][] {
  if (orderedCandidates.length < 6) return [];

  const topSix = orderedCandidates.slice(0, 6);
  const probabilities = topSix.map((candidate) => {
    const value = Number(candidate.probability);
    return candidate.probability != null && Number.isFinite(value) && value > 0 && value <= 100
      ? value / 100
      : Number.NaN;
  });
  if (probabilities.some((value) => !Number.isFinite(value))) return [];

  let bestIndices: [number, number, number] | null = null;
  let bestBalanceScore = Number.NEGATIVE_INFINITY;

  // Every unique partition is represented once by requiring index 0 in A.
  for (let first = 1; first < 5; first += 1) {
    for (let second = first + 1; second < 6; second += 1) {
      const indices: [number, number, number] = [0, first, second];
      const selected = new Set(indices);
      const complement = topSix.flatMap((_candidate, index) => selected.has(index) ? [] : [index]);
      if (complement.length !== 3) continue;

      const firstProduct = indices.reduce((product, index) => product * (probabilities[index] ?? 0), 1);
      const secondProduct = complement.reduce((product, index) => product * (probabilities[index] ?? 0), 1);
      if (firstProduct <= 0 || secondProduct <= 0) continue;

      // Minimize the gap between the two coupon probabilities. This
      // maximizes the weaker coupon's probability, not P(A OR B).
      const balanceScore = -Math.abs(Math.log(firstProduct) - Math.log(secondProduct));
      if (balanceScore > bestBalanceScore + 1e-12) {
        bestBalanceScore = balanceScore;
        bestIndices = indices;
      }
    }
  }

  if (!bestIndices) return [];
  const selected = new Set(bestIndices);
  const firstCoupon = topSix.filter((_candidate, index) => selected.has(index));
  const secondCoupon = topSix.filter((_candidate, index) => !selected.has(index));
  return [firstCoupon, secondCoupon];
}
