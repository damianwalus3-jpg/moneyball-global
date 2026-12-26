/**
 * Bounded OddsPapi G3 history importer throughput.
 *
 * Discovery endpoints consume the monthly free-plan request budget.
 * /historical-odds is quota-free, but the provider accepts at most three
 * bookmaker slugs per call and requires a three-second gap per API key.
 * Retain every bookmaker enabled on the account, group them into sets of
 * three, and size each Cron step so it makes at most 18 historical calls.
 */
export const GLOBAL_G3_TOURNAMENTS_PER_STEP = 5;
export const GLOBAL_G3_FIXTURES_PER_STEP = 10;
export const GLOBAL_G3_BOOKMAKERS_PER_HISTORICAL_REQUEST = 3;
export const GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP = 18;
export const GLOBAL_G3_DISCOVERY_DELAY_MS = 550;
export const GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS = 4_600;
export const GLOBAL_G3_MAX_HISTORICAL_STEP_DELAY_MS =
  (GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP - 1) * GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS;

export function canRunNextGlobalG3HistoricalBookmakerCall(callsMade: number): boolean {
  return Number.isSafeInteger(callsMade) &&
    callsMade >= 0 &&
    callsMade < GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP;
}

export function getGlobalG3HistoricalFixturesPerStep(bookmakerCount: number): number {
  if (!Number.isSafeInteger(bookmakerCount) || bookmakerCount <= 0) return 0;
  const bookmakerBatches = Math.ceil(bookmakerCount / GLOBAL_G3_BOOKMAKERS_PER_HISTORICAL_REQUEST);
  return Math.max(
    1,
    Math.min(
      GLOBAL_G3_FIXTURES_PER_STEP,
      Math.floor(GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP / bookmakerBatches),
    ),
  );
}

export function sliceGlobalG3HistoricalBookmakerBatches(
  bookmakers: readonly string[],
): string[][] {
  const batches: string[][] = [];
  for (let index = 0; index < bookmakers.length; index += GLOBAL_G3_BOOKMAKERS_PER_HISTORICAL_REQUEST) {
    batches.push(bookmakers.slice(index, index + GLOBAL_G3_BOOKMAKERS_PER_HISTORICAL_REQUEST));
  }
  return batches;
}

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
  limit = GLOBAL_G3_FIXTURES_PER_STEP,
): T[] {
  const safeCursor = Number.isSafeInteger(cursor) ? Math.max(0, cursor) : 0;
  const safeLimit = Number.isSafeInteger(limit)
    ? Math.max(1, Math.min(GLOBAL_G3_FIXTURES_PER_STEP, limit))
    : GLOBAL_G3_FIXTURES_PER_STEP;
  return fixtures.slice(safeCursor, safeCursor + safeLimit);
}
