import { describe, expect, it } from "vitest";
import {
  addCalendarDaysToDayKey,
  brusselsDayKey,
  GLOBAL_FIXTURE_WINDOW_DAYS,
  isFutureBrusselsKickoffWithinDays,
} from "./time";

describe("GLOBAL Brussels calendar fixture window", () => {
  it("uses only one inclusive Brussels calendar date", () => {
    expect(GLOBAL_FIXTURE_WINDOW_DAYS).toBe(1);
    expect(addCalendarDaysToDayKey("2026-12-23", 0)).toBe("2026-12-23");
    expect(addCalendarDaysToDayKey("2026-03-27", 0)).toBe("2026-03-27");
    expect(addCalendarDaysToDayKey("2026-10-24", 0)).toBe("2026-10-24");
  });

  it("accepts future kickoffs today and rejects every following Brussels date", () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    expect(isFutureBrusselsKickoffWithinDays("2026-12-23T20:00:00.000Z", now)).toBe(true);
    expect(isFutureBrusselsKickoffWithinDays("2026-12-23T22:59:00.000Z", now)).toBe(true);
    expect(isFutureBrusselsKickoffWithinDays("2026-12-24T00:00:00.000Z", now)).toBe(false);
  });

  it("rejects past, invalid and out-of-day kickoffs", () => {
    const now = Date.parse("2026-12-23T22:30:00.000Z");
    expect(isFutureBrusselsKickoffWithinDays("2026-12-23T22:00:00.000Z", now)).toBe(false);
    expect(isFutureBrusselsKickoffWithinDays("2026-12-24T12:00:00.000Z", now)).toBe(false);
    expect(isFutureBrusselsKickoffWithinDays("invalid", now)).toBe(false);
    expect(isFutureBrusselsKickoffWithinDays(null, now)).toBe(false);
  });

  it("uses the Brussels date when the UTC date differs", () => {
    const now = Date.parse("2026-12-23T23:30:00.000Z");
    expect(brusselsDayKey(new Date(now))).toBe("2026-12-24");
    expect(isFutureBrusselsKickoffWithinDays("2026-12-24T20:00:00.000Z", now)).toBe(true);
    expect(isFutureBrusselsKickoffWithinDays("2026-12-25T00:00:00.000Z", now)).toBe(false);
  });
});
