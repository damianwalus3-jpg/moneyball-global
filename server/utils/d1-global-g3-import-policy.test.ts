import { describe, expect, it } from "vitest";
import {
  getGlobalG3HistoricalFixturesPerStep,
  getNextGlobalG3DiscoveryAt,
  selectGlobalG3HistoricalTargets,
  summarizeGlobalG3DiscoveryBudget,
  GLOBAL_G3_ODDS_HISTORY_START_AT,
  isGlobalG3DiscoveryStepDue,
  GLOBAL_G3_DISCOVERY_INTERVAL_MS,
  canRunNextGlobalG3HistoricalBookmakerCall,
  GLOBAL_G3_BOOKMAKERS_PER_HISTORICAL_REQUEST,
  GLOBAL_G3_DISCOVERY_DELAY_MS,
  GLOBAL_G3_DISCOVERY_WINDOWS_PER_STEP,
  GLOBAL_G3_FIXTURES_PER_STEP,
  GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS,
  GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP,
  GLOBAL_G3_MAX_HISTORICAL_STEP_DELAY_MS,
  sliceGlobalG3DiscoveryWindowBatch,
  sliceGlobalG3HistoricalBookmakerBatches,
  sliceGlobalG3FixtureBatch,
} from "./d1-global-g3-import-policy";

describe("bounded GLOBAL G3 free historical import throughput", () => {
  it("includes development, validation and untouched-holdout fixtures inside the provider history window", () => {
    const targets = [
      { id: "dev-2025", kickoff_at: "2025-12-31T23:59:59.999Z", split: "development" },
      { id: "dev-2026", kickoff_at: "2026-01-01T00:00:00.000Z", split: "development" },
      { id: "dev-late", kickoff_at: "2026-08-01T12:00:00.000Z", split: "development" },
      { id: "validation", kickoff_at: "2026-10-28T12:00:00.000Z", split: "validation" },
      { id: "holdout", kickoff_at: "2026-12-20T12:00:00.000Z", split: "untouched_holdout" },
    ];
    expect(GLOBAL_G3_ODDS_HISTORY_START_AT).toBe("2026-01-01T00:00:00.000Z");
    expect(selectGlobalG3HistoricalTargets(targets).map(row => row.id)).toEqual([
      "dev-2026", "dev-late", "validation", "holdout",
    ]);
  });


  it("calculates every quota-metered discovery call against the protected monthly reserve", () => {
    const targets = [
      { id: "before-floor", kickoff_at: "2025-12-31T23:59:59.999Z" },
      { id: "jan-1", kickoff_at: "2026-01-01T10:00:00.000Z" },
      { id: "jan-9", kickoff_at: "2026-01-09T12:00:00.000Z" },
      { id: "jan-10", kickoff_at: "2026-01-10T12:00:00.000Z" },
      { id: "dec", kickoff_at: "2026-12-20T12:00:00.000Z" },
    ];
    const estimate = summarizeGlobalG3DiscoveryBudget(targets, 80);
    expect(estimate).toMatchObject({
      history_floor: "2026-01-01T00:00:00.000Z",
      eligible_targets: 4,
      discovery_windows: 3,
      discovery_window_days: 9,
      windows_per_scheduled_step: 42,
      scheduled_discovery_steps: 1,
      market_catalogue_requests: 1,
      required_monthly_requests: 4,
      reserved_monthly_requests: 80,
      fits_reserved_budget: true,
    });
    expect(summarizeGlobalG3DiscoveryBudget(targets, 3).fits_reserved_budget).toBe(false);
  });

  it("rejects an invalid discovery request reserve", () => {
    expect(() => summarizeGlobalG3DiscoveryBudget([], 0))
      .toThrow("GLOBAL_G3_INVALID_DISCOVERY_REQUEST_RESERVE");
    expect(() => summarizeGlobalG3DiscoveryBudget([], 1.5))
      .toThrow("GLOBAL_G3_INVALID_DISCOVERY_REQUEST_RESERVE");
  });


  it("sorts eligible historical targets chronologically so development imports precede evaluation partitions", () => {
    const targets = [
      { id: "holdout", kickoff_at: "2026-12-20T12:00:00.000Z", split: "untouched_holdout" },
      { id: "development-late", kickoff_at: "2026-10-27T12:00:00.000Z", split: "development" },
      { id: "before-history-floor", kickoff_at: "2025-12-31T23:59:59.999Z", split: "development" },
      { id: "validation-late", kickoff_at: "2026-11-29T12:00:00.000Z", split: "validation" },
      { id: "development-early", kickoff_at: "2026-01-01T00:00:00.000Z", split: "development" },
      { id: "validation-early", kickoff_at: "2026-10-27T12:00:00.000Z", split: "validation" },
      { id: "invalid", kickoff_at: "not-a-date", split: "development" },
    ];
    expect(selectGlobalG3HistoricalTargets(targets).map(row => row.id)).toEqual([
      "development-early",
      "development-late",
      "validation-early",
      "validation-late",
      "holdout",
    ]);
  });

  it("batches all 42 quota-metered discovery windows in one pass and eighteen history fixtures per Cron slot", () => {
    expect(GLOBAL_G3_DISCOVERY_WINDOWS_PER_STEP).toBe(42);
    expect(GLOBAL_G3_DISCOVERY_INTERVAL_MS).toBe(30 * 60 * 1000);
    expect(GLOBAL_G3_FIXTURES_PER_STEP).toBe(18);
    expect(GLOBAL_G3_BOOKMAKERS_PER_HISTORICAL_REQUEST).toBe(3);
    expect(GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP).toBe(18);
  });

  it("throttles date-window discovery to the scheduled half-hour cadence", () => {
    const last = "2026-12-26T08:00:00.000Z";
    expect(isGlobalG3DiscoveryStepDue(last, Date.parse("2026-12-26T08:29:59.999Z"))).toBe(false);
    expect(isGlobalG3DiscoveryStepDue(last, Date.parse("2026-12-26T08:30:00.000Z"))).toBe(true);
    expect(getNextGlobalG3DiscoveryAt(last)).toBe("2026-12-26T08:30:00.000Z");
    expect(isGlobalG3DiscoveryStepDue("invalid", Date.parse("2026-12-26T08:30:00.000Z"))).toBe(false);
  });

  it("enforces the hard limit of eighteen history calls per scheduled step", () => {
    expect(canRunNextGlobalG3HistoricalBookmakerCall(0)).toBe(true);
    expect(canRunNextGlobalG3HistoricalBookmakerCall(17)).toBe(true);
    expect(canRunNextGlobalG3HistoricalBookmakerCall(18)).toBe(false);
    expect(canRunNextGlobalG3HistoricalBookmakerCall(19)).toBe(false);
    expect(canRunNextGlobalG3HistoricalBookmakerCall(-1)).toBe(false);
    expect(canRunNextGlobalG3HistoricalBookmakerCall(Number.NaN)).toBe(false);
  });

  it("keeps the eighteen historical calls above the provider's three-second rate limit", () => {
    expect(GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS).toBe(3_200);
    expect(GLOBAL_G3_MAX_HISTORICAL_STEP_DELAY_MS).toBe(54_400);
    expect(GLOBAL_G3_MAX_HISTORICAL_STEP_DELAY_MS).toBeLessThan(60_000);
    expect(GLOBAL_G3_DISCOVERY_DELAY_MS).toBeGreaterThanOrEqual(500);
  });

  it("sizes fixture batches by the number of three-bookmaker history calls", () => {
    expect(getGlobalG3HistoricalFixturesPerStep(3)).toBe(18);
    expect(getGlobalG3HistoricalFixturesPerStep(9)).toBe(6);
    expect(getGlobalG3HistoricalFixturesPerStep(12)).toBe(4);
    expect(getGlobalG3HistoricalFixturesPerStep(21)).toBe(2);
    expect(getGlobalG3HistoricalFixturesPerStep(54)).toBe(1);
    expect(getGlobalG3HistoricalFixturesPerStep(72)).toBe(1);
    expect(getGlobalG3HistoricalFixturesPerStep(300)).toBe(1);
    expect(getGlobalG3HistoricalFixturesPerStep(0)).toBe(0);
  });

  it("never schedules more than eighteen historical requests for any bookmaker count", () => {
    for (let bookmakerCount = 1; bookmakerCount <= 300; bookmakerCount++) {
      const bookmakerBatches = Math.ceil(
        bookmakerCount / GLOBAL_G3_BOOKMAKERS_PER_HISTORICAL_REQUEST,
      );
      const fixturesPerStep = getGlobalG3HistoricalFixturesPerStep(bookmakerCount);
      expect(fixturesPerStep).toBeGreaterThanOrEqual(1);
      expect(fixturesPerStep).toBeLessThanOrEqual(GLOBAL_G3_FIXTURES_PER_STEP);
      if (bookmakerBatches <= GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP) {
        expect(fixturesPerStep * bookmakerBatches).toBeLessThanOrEqual(
          GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP,
        );
      } else {
        // One fixture is resumed across Cron slots. The importer persists its
        // bookmaker cursor after each successful call and stops at call 18.
        expect(fixturesPerStep).toBe(1);
        expect(canRunNextGlobalG3HistoricalBookmakerCall(
          GLOBAL_G3_HISTORICAL_REQUESTS_PER_STEP,
        )).toBe(false);
      }
    }
  });

  it("splits every enabled account bookmaker into groups of at most three", () => {
    const books = Array.from({ length: 11 }, (_, index) => "book-" + index);
    const batches = sliceGlobalG3HistoricalBookmakerBatches(books);
    expect(batches).toEqual([
      books.slice(0, 3),
      books.slice(3, 6),
      books.slice(6, 9),
      books.slice(9, 12),
    ]);
    expect(batches.every(batch => batch.length <= 3)).toBe(true);
    expect(batches.flat()).toEqual(books);
  });

  it("returns the full 42-window discovery range in one pass without skipping or duplicating", () => {
    const input = Array.from({ length: 42 }, (_, index) => "window-" + index);
    const first = sliceGlobalG3DiscoveryWindowBatch(input, 0);
    const second = sliceGlobalG3DiscoveryWindowBatch(input, first.length);
    expect(first).toHaveLength(42);
    expect(second).toHaveLength(0);
    expect([...first, ...second]).toEqual(input);
    expect(sliceGlobalG3DiscoveryWindowBatch(input, 41)).toEqual(input.slice(41));
    expect(sliceGlobalG3DiscoveryWindowBatch(input, -5)).toEqual(input);
    expect(sliceGlobalG3DiscoveryWindowBatch(input, Number.NaN)).toEqual(input);
  });

  it("returns bounded eighteen-fixture batches without skipping or duplicating", () => {
    const input = Array.from({ length: 43 }, (_, index) => "fixture-" + index);
    const first = sliceGlobalG3FixtureBatch(input, 0);
    const second = sliceGlobalG3FixtureBatch(input, first.length);
    const third = sliceGlobalG3FixtureBatch(input, first.length + second.length);
    expect(first).toHaveLength(18);
    expect(second).toHaveLength(18);
    expect(third).toHaveLength(7);
    expect([...first, ...second, ...third]).toEqual(input);
    expect(sliceGlobalG3FixtureBatch(input, 0, 3)).toEqual(input.slice(0, 3));
    expect(sliceGlobalG3FixtureBatch(input, 3, 4)).toEqual(input.slice(3, 7));
  });
});
