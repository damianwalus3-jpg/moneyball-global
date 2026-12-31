import { buildOddsPapiSettledFixtureDiscoveryWindows } from "./d1-oddspapi-discovery-windows";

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
  return targets
    .map((target, originalIndex) => ({
      target,
      originalIndex,
      kickoff: Date.parse(String(target.kickoff_at ?? "")),
    }))
    .filter(item => Number.isFinite(item.kickoff) && item.kickoff >= cutoff)
    // Keep historical imports chronological even if a future caller returns
    // unordered D1 rows. Since the partitions are 60/20/20 by kickoff, this
    // guarantees development fixtures are discovered/imported before
    // validation and untouched holdout, making the 30+ development quote
    // acceptance criterion achievable as early as the source allows.
    .sort((left, right) =>
      left.kickoff - right.kickoff || left.originalIndex - right.originalIndex
    )
    .map(item => item.target);
}


export interface GlobalG3DiscoveryBudgetSummary {
  history_floor: string;
  eligible_targets: number;
  discovery_windows: number;
  discovery_window_days: number;
  windows_per_scheduled_step: number;
  scheduled_discovery_steps: number;
  market_catalogue_requests: number;
  required_monthly_requests: number;
  reserved_monthly_requests: number;
  fits_reserved_budget: boolean;
}

/**
 * Estimate every quota-metered call needed to discover the exact historical
 * fixtures before the unmetered historical-odds import. Includes one market
 * catalogue request and fails closed on invalid budget configuration.
 * This is a read-only estimate; it does not reserve or spend provider quota.
 */
export function summarizeGlobalG3DiscoveryBudget(
  targets: readonly { id?: string | null; kickoff_at?: string | null }[],
  reservedMonthlyRequests: number,
): GlobalG3DiscoveryBudgetSummary {
  if (!Number.isSafeInteger(reservedMonthlyRequests) || reservedMonthlyRequests < 1) {
    throw new Error("GLOBAL_G3_INVALID_DISCOVERY_REQUEST_RESERVE");
  }
  const eligible = selectGlobalG3HistoricalTargets(targets);
  const windows = buildOddsPapiSettledFixtureDiscoveryWindows(
    eligible.flatMap(target => {
      const id = String(target.id ?? "").trim();
      const kickoff = String(target.kickoff_at ?? "").trim();
      return id && kickoff ? [{ id, kickoff_at: kickoff }] : [];
    }),
  );
  const marketCatalogueRequests = 1;
  const requiredMonthlyRequests = windows.length + marketCatalogueRequests;
  return {
    history_floor: GLOBAL_G3_ODDS_HISTORY_START_AT,
    eligible_targets: eligible.length,
    discovery_windows: windows.length,
    discovery_window_days: 9,
    windows_per_scheduled_step: GLOBAL_G3_DISCOVERY_WINDOWS_PER_STEP,
    scheduled_discovery_steps: Math.ceil(windows.length / GLOBAL_G3_DISCOVERY_WINDOWS_PER_STEP),
    market_catalogue_requests: marketCatalogueRequests,
    required_monthly_requests: requiredMonthlyRequests,
    reserved_monthly_requests: reservedMonthlyRequests,
    fits_reserved_budget: requiredMonthlyRequests <= reservedMonthlyRequests,
  };
}

// One scheduled slot sweeps the full 2026 archive range in a single pass.
// The maximum is 42 nine-day windows; 550 ms between calls respects the
// provider's 500 ms per-key limit. One market catalogue + 42 fixture discovery
// calls remain below the protected 80-request monthly G3 reserve.
export const GLOBAL_G3_DISCOVERY_WINDOWS_PER_STEP = 42;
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
