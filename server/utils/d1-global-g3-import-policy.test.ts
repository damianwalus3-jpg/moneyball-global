import { describe, expect, it } from "vitest";
import {
  GLOBAL_G3_DISCOVERY_DELAY_MS,
  GLOBAL_G3_FIXTURES_PER_STEP,
  GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS,
  GLOBAL_G3_MAX_HISTORICAL_STEP_DELAY_MS,
  GLOBAL_G3_TOURNAMENTS_PER_STEP,
  sliceGlobalG3FixtureBatch,
  sliceGlobalG3TournamentBatch,
} from "./d1-global-g3-import-policy";

describe("bounded GLOBAL G3 free historical import throughput", () => {
  it("uses five discovery leagues and ten historical fixtures per scheduled step", () => {
    expect(GLOBAL_G3_TOURNAMENTS_PER_STEP).toBe(5);
    expect(GLOBAL_G3_FIXTURES_PER_STEP).toBe(10);
  });

  it("keeps the maximum historical inter-request delay below one minute", () => {
    expect(GLOBAL_G3_HISTORICAL_ODDS_DELAY_MS).toBe(4_600);
    expect(GLOBAL_G3_MAX_HISTORICAL_STEP_DELAY_MS).toBe(41_400);
    expect(GLOBAL_G3_MAX_HISTORICAL_STEP_DELAY_MS).toBeLessThan(60_000);
    expect(GLOBAL_G3_DISCOVERY_DELAY_MS * (GLOBAL_G3_TOURNAMENTS_PER_STEP - 1))
      .toBeLessThan(5_000);
  });

  it("returns bounded consecutive batches without skipping or duplicating fixtures", () => {
    const input = Array.from({ length: 27 }, (_, index) => "fixture-" + index);
    const first = sliceGlobalG3FixtureBatch(input, 0);
    const second = sliceGlobalG3FixtureBatch(input, first.length);
    const third = sliceGlobalG3FixtureBatch(input, first.length + second.length);
    expect(first).toHaveLength(10);
    expect(second).toHaveLength(10);
    expect(third).toHaveLength(7);
    expect([...first, ...second, ...third]).toEqual(input);
  });

  it("returns bounded discovery batches and normalises invalid cursors safely", () => {
    const input = Array.from({ length: 12 }, (_, index) => "league-" + index);
    expect(sliceGlobalG3TournamentBatch(input, 0)).toEqual(input.slice(0, 5));
    expect(sliceGlobalG3TournamentBatch(input, 5)).toEqual(input.slice(5, 10));
    expect(sliceGlobalG3TournamentBatch(input, 10)).toEqual(input.slice(10));
    expect(sliceGlobalG3TournamentBatch(input, -5)).toEqual(input.slice(0, 5));
    expect(sliceGlobalG3TournamentBatch(input, Number.NaN)).toEqual(input.slice(0, 5));
  });
});
