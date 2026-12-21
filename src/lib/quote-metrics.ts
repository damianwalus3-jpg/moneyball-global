export interface QuoteMetrics {
  ev_percent: number | null;
  potential_return: number | null;
}

/** Calculate display/storage metrics for one probability + one exact quote. */
export function calculateQuoteMetrics(
  probabilityValue: unknown,
  oddsValue: unknown,
  stakeValue: unknown = 5,
): QuoteMetrics {
  const odds = oddsValue == null || oddsValue === "" ? NaN : Number(oddsValue);
  const stake = stakeValue == null || stakeValue === "" ? NaN : Number(stakeValue);
  if (!Number.isFinite(odds) || odds <= 1) return { ev_percent: null, potential_return: null };

  const potentialReturn = Number.isFinite(stake) && stake >= 0
    ? Math.round((stake * odds + Number.EPSILON) * 100) / 100
    : null;
  const probability = probabilityValue == null || probabilityValue === "" ? NaN : Number(probabilityValue);
  if (!Number.isFinite(probability) || probability < 0 || probability > 100) {
    return { ev_percent: null, potential_return: potentialReturn };
  }
  const rawEvPercent = (probability / 100 * odds - 1) * 100;
  return {
    ev_percent: Math.round((rawEvPercent + Number.EPSILON) * 100) / 100,
    potential_return: potentialReturn,
  };
}
