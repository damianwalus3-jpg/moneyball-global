import { describe, expect, it } from "vitest";
import { shouldSkipArchiveRetry } from "./d1-european-archive-retry";

describe("European archive explicit retry policy", () => {
  const now = new Date("2026-12-18T12:00:00.000Z");

  it("does not duplicate jobs that are already queued or running", () => {
    expect(shouldSkipArchiveRetry("queued", null, now, true)).toBe(true);
    expect(shouldSkipArchiveRetry("running", null, now, true)).toBe(true);
  });

  it("respects the automatic backoff after an error", () => {
    expect(shouldSkipArchiveRetry("error", "2026-12-18T13:00:00.000Z", now, false)).toBe(true);
    expect(shouldSkipArchiveRetry("error", "2026-12-18T11:00:00.000Z", now, false)).toBe(false);
  });

  it("allows an explicit owner retry to override the backoff", () => {
    expect(shouldSkipArchiveRetry("error", "2026-12-19T00:00:00.000Z", now, true)).toBe(false);
  });

  it("does not block a job with no valid retry timestamp", () => {
    expect(shouldSkipArchiveRetry("error", null, now, false)).toBe(false);
    expect(shouldSkipArchiveRetry("error", "not-a-date", now, false)).toBe(false);
    expect(shouldSkipArchiveRetry("complete", null, now, true)).toBe(false);
  });
});
