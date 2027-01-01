/** EUROPA requires a wider verified form sample than the separate GLOBAL analysis path. */
export const EUROPEAN_HISTORY_ENRICHMENT_ENABLED_BY_DEFAULT = true;
export const MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES = 10;

/** Both teams must have at least ten distinct verified results before coupon eligibility. */
export function hasMinimumEuropeanTeamHistory(homeMatches: unknown, awayMatches: unknown): boolean {
  const home = Number(homeMatches);
  const away = Number(awayMatches);
  return Number.isSafeInteger(home) && home >= MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES &&
    Number.isSafeInteger(away) && away >= MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES;
}


/** Coupon-ready European history: both teams meet the 10-match floor and coverage is at least 55%. */
export function hasEuropeanCouponHistory(
  homeMatches: unknown,
  awayMatches: unknown,
  coveragePercent: unknown,
): boolean {
  const coverage = Number(coveragePercent);
  return hasMinimumEuropeanTeamHistory(homeMatches, awayMatches) &&
    Number.isFinite(coverage) && coverage >= 55;
}
