/**
 * Bounded OddsPapi G3 history importer throughput.
 *
 * One quota-metered /fixtures query discovers all settled soccer fixtures
 * inside a targeted UTC window shorter than ten days. The account's monthly
 * discovery allowance is reserved before each query; the existing free
 * /historical-odds endpoint does not consume that monthly allowance but still
 * requires at least three seconds between calls.
 */
export const GLOBAL_G3_ODDS_HISTORY_START_AT = "2026-01-01T00:00:00.000Z";

/**
 * Historical market coverage from OddsPapi begins in January 2026.
 * Keep every chronological partition inside that archive window: development
 * is training evidence, validation/holdout are evaluation-only evidence.
 */
export function selectGlobalG3HistoricalTargets<T extends { kickoff_at?: string | null }>(
  targets: readonly T[],
): T[] {
  const cutoff = Date.parse(GLOBAL_G3_ODDS_HISTORY_START_AT);
  return targets.filter(target => {
    const kickoff = Date.parse(String(target.kickoff_at ?? ""));
    return Number.isFinite(kickoff) && kickoff >= cutoff;
  });
}

// One scheduled slot may consume a bounded batch of discovery calls. The
// provider's /fixtures rate limit is 500 ms per key; 550 ms preserves margin.
// A full 2026 calendar span requires at most 42 nine-day windows, so 14 per
// slot completes discovery in at most three half-hour slots (within the 80-call
// G3 monthly reserve, including the single market catalogue request).
export const GLOBAL_G3_DISCOVERY_WINDOWS_PER_STEP = 14;
export const GLOBAL_G3_DISCOVERY_INTERVAL_MS = 30 * 60 * 1000;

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

// With the free history endpoint restricted to three bookmakers, each fixture
// needs one historical call. Eighteen calls per slot use the existing hard
// network budget while observing the provider's 3-second per-key rate limit.
export const GLOBAL_G3_FIXTURES_PER_STEP = 18;
export const GLOBAL_G3_BOOKMAKERS_PER_HISTORICAL_REQUEST = 3;
export const GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP = 18;
export const GLOBAL_G3_DISCOVERY_DELAY_MS = 550;
export const GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS = 3_200;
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

export function sliceGlobalG3DiscoveryWindowBatch<T>(
  windows: readonly T[],
  cursor: number,
): T[] {
  const safeCursor = Number.isSafeInteger(cursor) ? Math.max(0, cursor) : 0;
  return windows.slice(safeCursor, safeCursor + GLOBAL_G3_DISCOVERY_WINDOWS_PER_STEP);
}

export function sliceGlobalG3FixtureBatch<T>(
  fixtures: readonly T[],
  cursor: number,
  limit = GLOBAL_G3_FIXTURES_PER_STEP,
): T[] {
  const safeCursor = Number.isSafeInteger(cursor) ? Math.max(0, cursor) : 0;
  const safeLimit = Number.isSafeInteger(limit)
    ? Math.max(1, Math.min(GLOBAL_G3_FIXTURES_PER_STEP, Number(limit)))
    : GLOBAL_G3_FIXTURES_PER_STEP;
  return fixtures.slice(safeCursor, safeCursor + safeLimit);
}
