import { describe, expect, it } from "vitest";
import {
  getGlobalG3HistoricalFixturesPerStep,
  getNextGlobalG3DiscoveryAt,
  selectGlobalG3HistoricalTargets,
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

  it("uses one quota-metered settled-fixture window per half-hour Cron slot", () => {
    expect(GLOBAL_G3_DISCOVERY_WINDOWS_PER_STEP).toBe(1);
    expect(GLOBAL_G3_DISCOVERY_INTERVAL_MS).toBe(30 * 60 * 1000);
    expect(GLOBAL_G3_FIXTURES_PER_STEP).toBe(10);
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

  it("keeps the maximum historical inter-request delay below ninety seconds", () => {
    expect(GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS).toBe(4_600);
    expect(GLOBAL_G3_MAX_HISTORICAL_STEP_DELAY_MS).toBe(78_200);
    expect(GLOBAL_G3_MAX_HISTORICAL_STEP_DELAY_MS).toBeLessThan(90_000);
    expect(GLOBAL_G3_DISCOVERY_DELAY_MS).toBeGreaterThanOrEqual(500);
  });

  it("sizes fixture batches by the number of three-bookmaker history calls", () => {
    expect(getGlobalG3HistoricalFixturesPerStep(3)).toBe(10);
    expect(getGlobalG3HistoricalFixturesPerStep(9)).toBe(6);
    expect(getGlobalG3HistoricalFixturesPerStep(12)).toBe(4);
    expect(getGlobalG3HistoricalFixturesPerStep(21)).toBe(2);
    expect(getGlobalG3HistoricalFixturesPerStep(54)).toBe(1);
    expect(getGlobalG3HistoricalFixturesPerStep(72)).toBe(1);
    expect(getGlobalG3HistoricalFixturesPerStep(300)).toBe(1);
    expect(getGlobalG3HistoricalFixturesPerStep(0)).toBe(0);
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

  it("returns one consecutive discovery window per slot without skipping", () => {
    const input = Array.from({ length: 12 }, (_, index) => "window-" + index);
    expect(sliceGlobalG3DiscoveryWindowBatch(input, 0)).toEqual(input.slice(0, 1));
    expect(sliceGlobalG3DiscoveryWindowBatch(input, 1)).toEqual(input.slice(1, 2));
    expect(sliceGlobalG3DiscoveryWindowBatch(input, 11)).toEqual(input.slice(11));
    expect(sliceGlobalG3DiscoveryWindowBatch(input, -5)).toEqual(input.slice(0, 1));
    expect(sliceGlobalG3DiscoveryWindowBatch(input, Number.NaN)).toEqual(input.slice(0, 1));
  });

  it("returns bounded consecutive fixture batches without skipping or duplicating", () => {
    const input = Array.from({ length: 27 }, (_, index) => "fixture-" + index);
    const first = sliceGlobalG3FixtureBatch(input, 0);
    const second = sliceGlobalG3FixtureBatch(input, first.length);
    const third = sliceGlobalG3FixtureBatch(input, first.length + second.length);
    expect(first).toHaveLength(10);
    expect(second).toHaveLength(10);
    expect(third).toHaveLength(7);
    expect([...first, ...second, ...third]).toEqual(input);
    expect(sliceGlobalG3FixtureBatch(input, 0, 3)).toEqual(input.slice(0, 3));
    expect(sliceGlobalG3FixtureBatch(input, 3, 4)).toEqual(input.slice(3, 7));
  });
});
