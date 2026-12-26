import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GLOBAL_WORKER_ODDS_MAX_PAGES_PER_SCAN,
  groupUpcomingGlobalOddsFixtures,
} from "./d1-global-worker-odds-window";

describe("GLOBAL Worker API-Football odds date window", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("groups future fixtures from all seven Brussels calendar dates in stable order", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T06:00:00.000Z"));
    const dates = [
      "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29",
      "2026-12-30", "2026-12-31", "2027-01-01",
    ];
    const matches = [...dates].reverse().map((kickoff_date, index) => ({
      id: "match-" + index,
      kickoff_date,
      kickoff_at: kickoff_date + "T12:00:00.000Z",
      status: "scheduled",
    }));
    const groups = groupUpcomingGlobalOddsFixtures(matches, "2026-12-26", "2027-01-01");
    expect(groups.map(group => group.date)).toEqual(dates);
    expect(groups).toHaveLength(7);
    expect(groups.every(group => group.matches.length === 1)).toBe(true);
    expect(GLOBAL_WORKER_ODDS_MAX_PAGES_PER_SCAN).toBe(12);
  });

  it("excludes the eighth date, past kickoffs, live and finished matches", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T06:00:00.000Z"));
    const matches = [
      { id: "valid", kickoff_date: "2026-12-27", kickoff_at: "2026-12-27T12:00:00.000Z", status: "scheduled" },
      { id: "eighth-day", kickoff_date: "2027-01-02", kickoff_at: "2027-01-02T12:00:00.000Z", status: "scheduled" },
      { id: "past", kickoff_date: "2026-12-26", kickoff_at: "2026-12-26T05:00:00.000Z", status: "scheduled" },
      { id: "live", kickoff_date: "2026-12-27", kickoff_at: "2026-12-27T13:00:00.000Z", status: "live" },
      { id: "finished", kickoff_date: "2026-12-28", kickoff_at: "2026-12-28T13:00:00.000Z", status: "finished" },
    ];
    const groups = groupUpcomingGlobalOddsFixtures(matches, "2026-12-26", "2027-01-01");
    expect(groups.flatMap(group => group.matches.map(match => match.id))).toEqual(["valid"]);
  });

  it("fails closed for malformed dates and inverted window bounds", () => {
    const matches = [{
      id: "match",
      kickoff_date: "2026-12-27",
      kickoff_at: "2026-12-27T12:00:00.000Z",
      status: "scheduled",
    }];
    expect(groupUpcomingGlobalOddsFixtures(matches, "bad-date", "2027-01-01")).toEqual([]);
    expect(groupUpcomingGlobalOddsFixtures(matches, "2027-01-01", "2026-12-26")).toEqual([]);
  });
});
