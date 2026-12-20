/**
 * Split the six highest-ranked eligible picks into two three-leg MEGA coupons.
 *
 * With independent leg probabilities and the same six fixtures in both
 * allocations, the probability of at least one MEGA winning is maximized
 * when the two coupon hit probabilities are as close as possible:
 * P(A wins OR B wins) = P(A) + P(B) - P(A)P(B).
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

      // Equal products maximize P(A wins OR B wins), because their product
      // P(A)P(B) is constant across all partitions of the same six legs.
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
