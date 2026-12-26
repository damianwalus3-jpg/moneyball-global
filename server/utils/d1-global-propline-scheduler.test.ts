import { describe, expect, it } from "vitest";
import {
  getGlobalPropLineSchedulerStateDataset,
  isGlobalPropLineTargetMatch,
} from "./d1-global-propline-scheduler";

const now = Date.parse("2026-12-26T16:00:00.000Z");
const base = {
  country: "Libya",
  competition: "Premier League",
  gender: "men",
  home_team: "Al Ahli Benghazi",
  away_team: "Al-Nasr",
  kickoff_at: "2026-12-26T18:00:00.000Z",
  status: "scheduled",
};

describe("scheduled GLOBAL PropLine target safety", () => {
  it("accepts future senior domestic fixtures in the non-European GLOBAL scope", () => {
    expect(isGlobalPropLineTargetMatch(base, now)).toBe(true);
  });

  it("excludes Egypt and all geographic-Europe/UEFA countries", () => {
    expect(isGlobalPropLineTargetMatch({ ...base, country: "Egypt" }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({ ...base, country: "Belgium" }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({ ...base, country: "France" }, now)).toBe(false);
  });

  it("rejects women, youth and excluded senior competitions/teams", () => {
    expect(isGlobalPropLineTargetMatch({ ...base, competition: "Premier League Women" }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({ ...base, gender: "women" }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({ ...base, home_team: "Al Ahli U21" }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({ ...base, competition: "Premier League 2" }, now)).toBe(false);
  });

  it("rejects started/live/finished, invalid and non-scheduled fixtures", () => {
    expect(isGlobalPropLineTargetMatch({ ...base, kickoff_at: "2026-12-26T15:00:00.000Z" }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({ ...base, status: "live" }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({ ...base, status: "finished" }, now)).toBe(false);
    expect(isGlobalPropLineTargetMatch({ ...base, kickoff_at: "not-a-date" }, now)).toBe(false);
  });

  it("stores scheduled progress in a per-owner namespace", () => {
    expect(getGlobalPropLineSchedulerStateDataset("owner-1"))
      .toBe("global_propline_scheduler_v1:owner-1");
    expect(getGlobalPropLineSchedulerStateDataset("owner-2"))
      .not.toBe(getGlobalPropLineSchedulerStateDataset("owner-1"));
  });
});
