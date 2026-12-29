import { describe, expect, it } from "vitest";
import { isGlobalG3OddsRelayCronSlot } from "./d1-global-g3-oddsrelay-scheduler";

describe("GLOBAL OddsRelay scheduled import slots", () => {
  it.each([
    ["2026-12-29T17:00:00.000Z", true],
    ["2026-12-29T17:15:00.000Z", true],
    ["2026-12-29T17:30:00.000Z", true],
    ["2026-12-29T17:45:00.000Z", true],
    ["2026-12-29T17:05:00.000Z", false],
    ["2026-12-29T17:10:00.000Z", false],
    ["2026-12-29T17:20:00.000Z", false],
    ["2026-12-29T17:55:00.000Z", false],
  ] as const)("accepts %s => %s", (timestamp, expected) => {
    expect(isGlobalG3OddsRelayCronSlot(Date.parse(timestamp))).toBe(expected);
  });

  it("fails closed for missing or invalid timestamps", () => {
    expect(isGlobalG3OddsRelayCronSlot(0)).toBe(false);
    expect(isGlobalG3OddsRelayCronSlot(Number.NaN)).toBe(false);
    expect(isGlobalG3OddsRelayCronSlot(Number.POSITIVE_INFINITY)).toBe(false);
  });
});
