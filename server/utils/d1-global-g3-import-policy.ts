/**
 * Bounded OddsPapi G3 history importer throughput.
 *
 * The provider's discovery endpoints consume the monthly free-plan request
 * budget, while /historical-odds is documented as free. Keep discovery small
 * and historical imports large enough to complete the 2024+ evidence cohort
 * promptly, but well below a Cloudflare scheduled-handler execution window.
 */
export const GLOBAL_G3_TOURNAMENTS_PER_STEP = 5;
export const GLOBAL_G3_FIXTURES_PER_STEP = 10;
export const GLOBAL_G3_DISCOVERY_DELAY_MS = 550;
export const GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS = 4_600;
export const GLOBAL_G3_MAX_HISTORICAL_STEP_DELAY_MS =
  (GLOBAL_G3_FIXTURES_PER_STEP - 1) * GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS;

export function sliceGlobalG3TournamentBatch<T>(
  tournaments: readonly T[],
  cursor: number,
): T[] {
  const safeCursor = Number.isSafeInteger(cursor) ? Math.max(0, cursor) : 0;
  return tournaments.slice(safeCursor, safeCursor + GLOBAL_G3_TOURNAMENTS_PER_STEP);
}

export function sliceGlobalG3FixtureBatch<T>(
  fixtures: readonly T[],
  cursor: number,
): T[] {
  const safeCursor = Number.isSafeInteger(cursor) ? Math.max(0, cursor) : 0;
  return fixtures.slice(safeCursor, safeCursor + GLOBAL_G3_FIXTURES_PER_STEP);
}
