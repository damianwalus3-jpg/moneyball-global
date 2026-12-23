import { describe, expect, it } from "vitest";
import {
  addCalendarDaysToDayKey,
  brusselsDayKey,
  GLOBAL_FIXTURE_WINDOW_DAYS,
  isFutureBrusselsKickoffWithinDays,
} from "./time";

describe("GLOBAL Brussels calendar fixture window", () => {
  it("uses seven inclusive Brussels calendar dates without DST drift", () => {
    expect(GLOBAL_FIXTURE_WINDOW_DAYS).toBe(7);
    expect(addCalendarDaysToDayKey("2026-12-23", 6)).toBe("2026-12-29");
    expect(addCalendarDaysToDayKey("2026-03-27", 6)).toBe("2026-04-02");
    expect(addCalendarDaysToDayKey("2026-10-24", 6)).toBe("2026-10-30");
  });

  it("accepts future kickoffs through the final included Brussels day", () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    expect(isFutureBrusselsKickoffWithinDays("2026-12-23T20:00:00.000Z", now)).toBe(true);
    expect(isFutureBrusselsKickoffWithinDays("2026-12-29T22:59:00.000Z", now)).toBe(true);
    expect(isFutureBrusselsKickoffWithinDays("2026-12-30T00:00:00.000Z", now)).toBe(false);
  });

  it("rejects past, invalid and out-of-window kickoffs", () => {
    const now = Date.parse("2026-12-23T22:30:00.000Z");
    expect(isFutureBrusselsKickoffWithinDays("2026-12-23T22:00:00.000Z", now)).toBe(false);
    expect(isFutureBrusselsKickoffWithinDays("invalid", now)).toBe(false);
    expect(isFutureBrusselsKickoffWithinDays(null, now)).toBe(false);
  });

  it("calculates the window in Brussels time even when UTC date differs", () => {
    const now = Date.parse("2026-12-23T23:30:00.000Z");
    expect(brusselsDayKey(new Date(now))).toBe("2026-12-24");
    expect(isFutureBrusselsKickoffWithinDays("2026-12-30T22:30:00.000Z", now)).toBe(true);
    expect(isFutureBrusselsKickoffWithinDays("2026-12-31T00:00:00.000Z", now)).toBe(false);
  });
});
