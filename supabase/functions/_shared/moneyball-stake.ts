/** Single source of truth for newly created Moneyball selections and coupons. */
export const FIXED_STAKE_EUR = 5 as const;

export function potentialReturnFromOdds(odds: unknown): number | null {
  const value = Number(odds);
  if (!Number.isFinite(value) || value <= 1) return null;
  return Math.round(FIXED_STAKE_EUR * value * 100) / 100;
}

export function preserveExistingPendingPredictionStake<
  T extends { odds?: unknown; stake?: unknown; potential_return?: unknown },
>(
  next: T,
  previous: { settlement_status?: unknown; verified?: unknown; stake?: unknown } | null | undefined,
): T {
  if (!previous || previous.settlement_status !== "pending" || previous.verified === true) return next;
  const previousStake = Number(previous.stake);
  if (!Number.isFinite(previousStake) || previousStake <= 0) return next;
  const odds = Number(next.odds);
  const potentialReturn = Number.isFinite(odds) && odds > 1
    ? Math.round(previousStake * odds * 100) / 100
    : null;
  return { ...next, stake: previousStake, potential_return: potentialReturn };
}
