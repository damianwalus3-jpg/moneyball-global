import { describe, expect, it } from "vitest";
import { canResumePartialOddsScan } from "./d1-scan-cooldown";

const base = {
  browserMode: true,
  currentOddsComplete: false,
  currentPagesFetched: 2,
  currentPagesTotal: 5,
  latestStatus: "completed",
  latestNotes: "Mecze: 20; API-Football: checked_partial; kursy strony: 2/5 (częściowo).",
  nowMs: Date.parse("2026-12-17T09:10:00.000Z"),
  lastStartedAt: "2026-12-17T09:09:59.000Z",
};

describe("partial API-Football odds scan cooldown", () => {
  it("allows continuation of a completed partial browser odds scan inside the normal cooldown", () => {
    expect(canResumePartialOddsScan(base)).toBe(true);
  });

  it("does not bypass cooldown for a new scan or a completed odds scan", () => {
    expect(canResumePartialOddsScan({ ...base, currentOddsComplete: true })).toBe(false);
    expect(canResumePartialOddsScan({ ...base, latestNotes: "Mecze: 20; API-Football: checked." })).toBe(false);
    expect(canResumePartialOddsScan({ ...base, browserMode: false })).toBe(false);
  });

  it("requires a real partial pagination cursor and a completed prior run", () => {
    expect(canResumePartialOddsScan({ ...base, currentPagesFetched: 0 })).toBe(false);
    expect(canResumePartialOddsScan({ ...base, currentPagesTotal: 2 })).toBe(false);
    expect(canResumePartialOddsScan({ ...base, latestStatus: "started" })).toBe(false);
    expect(canResumePartialOddsScan({ ...base, lastStartedAt: null })).toBe(false);
  });

  it("does not allow a scan from the future to bypass cooldown", () => {
    expect(canResumePartialOddsScan({
      ...base,
      lastStartedAt: "2026-12-17T09:10:01.000Z",
    })).toBe(false);
  });
});
