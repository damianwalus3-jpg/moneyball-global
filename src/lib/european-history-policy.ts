/** EUROPA requires a wider verified form sample than the separate GLOBAL analysis path. */
export const MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES = 10;

/** Both teams must have at least ten distinct verified results before coupon eligibility. */
export function hasMinimumEuropeanTeamHistory(homeMatches: unknown, awayMatches: unknown): boolean {
  const home = Number(homeMatches);
  const away = Number(awayMatches);
  return Number.isSafeInteger(home) && home >= MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES &&
    Number.isSafeInteger(away) && away >= MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES;
}
