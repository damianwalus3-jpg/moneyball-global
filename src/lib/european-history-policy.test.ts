import { describe, expect, it } from "vitest";
import {
  hasMinimumEuropeanTeamHistory,
  MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES,
} from "./european-history-policy";

describe("EUROPA verified history policy", () => {
  it("sets the per-team minimum to ten verified prior matches", () => {
    expect(MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES).toBe(10);
    expect(hasMinimumEuropeanTeamHistory(10, 10)).toBe(true);
    expect(hasMinimumEuropeanTeamHistory(12, 10)).toBe(true);
  });

  it("rejects nine or fewer matches for either team", () => {
    expect(hasMinimumEuropeanTeamHistory(9, 10)).toBe(false);
    expect(hasMinimumEuropeanTeamHistory(10, 9)).toBe(false);
    expect(hasMinimumEuropeanTeamHistory(4, 17)).toBe(false);
    expect(hasMinimumEuropeanTeamHistory(10, 10.5)).toBe(false);
    expect(hasMinimumEuropeanTeamHistory(null, 10)).toBe(false);
  });
});
