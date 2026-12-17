/** Single source of truth for newly created Moneyball selections and coupons. */
export const FIXED_STAKE_EUR = 5 as const;

export function potentialReturnFromOdds(odds: unknown): number | null {
  const value = Number(odds);
  if (!Number.isFinite(value) || value <= 1) return null;
  return Math.round(FIXED_STAKE_EUR * value * 100) / 100;
}
