import { describe, expect, it } from "vitest";
import {
  GLOBAL_G3_FINAL_PREMATCH_WINDOW_MS,
  isGlobalG3FinalSixHourPrematchSnapshot,
} from "./d1-global-prematch-snapshot";

describe("GLOBAL immutable pre-match evidence window", () => {
  const kickoff = Date.parse("2026-12-27T18:00:00.000Z");
  const iso = (value: number) => new Date(value).toISOString();
  const valid = {
    kickoff_at: iso(kickoff),
    price_timestamp: iso(kickoff - 3 * 60 * 60 * 1000),
    provider_polled_at: iso(kickoff - 2 * 60 * 60 * 1000),
    captured_at: iso(kickoff - 2 * 60 * 60 * 1000),
  };

  it("accepts a source quote observed inside the final six hours before kickoff", () => {
    expect(isGlobalG3FinalSixHourPrematchSnapshot(valid)).toBe(true);
  });

  it("accepts exactly six hours before kickoff, but rejects earlier quotes", () => {
    expect(isGlobalG3FinalSixHourPrematchSnapshot({
      ...valid,
      price_timestamp: iso(kickoff - GLOBAL_G3_FINAL_PREMATCH_WINDOW_MS),
    })).toBe(true);
    expect(isGlobalG3FinalSixHourPrematchSnapshot({
      ...valid,
      price_timestamp: iso(kickoff - GLOBAL_G3_FINAL_PREMATCH_WINDOW_MS - 1),
    })).toBe(false);
  });

  it("rejects a future source timestamp or a poll/capture after kickoff", () => {
    expect(isGlobalG3FinalSixHourPrematchSnapshot({
      ...valid,
      price_timestamp: iso(kickoff + 1),
    })).toBe(false);
    expect(isGlobalG3FinalSixHourPrematchSnapshot({
      ...valid,
      provider_polled_at: iso(kickoff + 1),
    })).toBe(false);
    expect(isGlobalG3FinalSixHourPrematchSnapshot({
      ...valid,
      captured_at: iso(kickoff + 1),
    })).toBe(false);
  });

  it("rejects incomplete or malformed timestamp evidence", () => {
    expect(isGlobalG3FinalSixHourPrematchSnapshot({
      ...valid,
      kickoff_at: "invalid",
    })).toBe(false);
    expect(isGlobalG3FinalSixHourPrematchSnapshot({
      ...valid,
      price_timestamp: "",
    })).toBe(false);
    expect(isGlobalG3FinalSixHourPrematchSnapshot({
      ...valid,
      provider_polled_at: "invalid",
    })).toBe(false);
  });

  it("does not reserve a unique evidence key before kickoff is within the capture window", () => {
    const captured = kickoff - 8 * 60 * 60 * 1000;
    expect(isGlobalG3FinalSixHourPrematchSnapshot({
      kickoff_at: iso(kickoff),
      price_timestamp: iso(captured),
      provider_polled_at: iso(captured),
      captured_at: iso(captured),
    })).toBe(false);
  });
});
