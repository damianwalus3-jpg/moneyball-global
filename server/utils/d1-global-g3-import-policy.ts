/**
 * Bounded OddsPapi G3 history importer throughput.
 *
 * Discovery endpoints consume the monthly free-plan request budget.
 * /historical-odds is quota-free, but the provider accepts at most three
 * bookmaker slugs per call and requires a three-second gap per API key.
 * Retain every bookmaker enabled on the account, group them into sets of
 * three, and size each Cron step so it makes at most 18 historical calls.
 */
// The free v4 plan has 250 billable discovery calls/month. One tournament
// per four-hour slot caps this importer at 186 fixture-list calls in a 31-day
// month, leaving room for /markets and /tournaments plus the protected reserve.
export const GLOBAL_G3_TOURNAMENTS_PER_STEP = 1;
export const GLOBAL_G3_DISCOVERY_INTERVAL_MS = 4 * 60 * 60 * 1000;

export function isGlobalG3DiscoveryStepDue(lastCompletedAt: string, now = Date.now()): boolean {
  const previous = Date.parse(lastCompletedAt);
  return Number.isFinite(previous) && Number.isFinite(now) &&
    now - previous >= GLOBAL_G3_DISCOVERY_INTERVAL_MS;
}

export function getNextGlobalG3DiscoveryAt(lastCompletedAt: string): string | null {
  const previous = Date.parse(lastCompletedAt);
  if (!Number.isFinite(previous)) return null;
  return new Date(previous + GLOBAL_G3_DISCOVERY_INTERVAL_MS).toISOString();
}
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
