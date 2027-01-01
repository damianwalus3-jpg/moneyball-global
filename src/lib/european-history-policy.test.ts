import { describe, expect, it } from "vitest";
import {
  EUROPEAN_HISTORY_ENRICHMENT_ENABLED_BY_DEFAULT,
  hasEuropeanCouponHistory,
  hasMinimumEuropeanTeamHistory,
  MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES,
} from "./european-history-policy";

describe("EUROPA verified history policy", () => {
  it("enables missing team-history enrichment by default", () => {
    expect(EUROPEAN_HISTORY_ENRICHMENT_ENABLED_BY_DEFAULT).toBe(true);
  });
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


describe("EUROPA coupon history readiness", () => {
  it("requires ten verified results for both teams and at least 55 percent coverage", () => {
    expect(hasEuropeanCouponHistory(10, 10, 55)).toBe(true);
    expect(hasEuropeanCouponHistory(14, 10, 75)).toBe(true);
    expect(hasEuropeanCouponHistory(9, 10, 100)).toBe(false);
    expect(hasEuropeanCouponHistory(10, 9, 100)).toBe(false);
    expect(hasEuropeanCouponHistory(10, 10, 54.99)).toBe(false);
    expect(hasEuropeanCouponHistory(10, 10, Number.NaN)).toBe(false);
  });
});
