import { describe, expect, it } from "vitest";
import {
  buildApiFootballOddsPagePlan,
  getBrusselsApiFootballOddsDays,
} from "./api-football-odds-date-plan";

describe("API-Football GLOBAL multi-date odds plan", () => {
  it("uses Brussels local calendar dates, including UTC midnight crossings", () => {
    expect(getBrusselsApiFootballOddsDays([
      "2026-12-26T22:30:00.000Z",
      "2026-12-26T23:15:00.000Z",
      "2026-12-27T12:00:00.000Z",
      "invalid",
    ], "2026-12-26")).toEqual(["2026-12-26", "2026-12-27"]);
  });

  it("uses the supplied fallback date when no kickoff is valid", () => {
    expect(getBrusselsApiFootballOddsDays(["invalid"], "2026-12-26")).toEqual(["2026-12-26"]);
  });

  it("spreads page one across every date before using remaining pagination budget", () => {
    const plan = buildApiFootballOddsPagePlan([
      { day: "2026-12-26", total_pages: 4 },
      { day: "2026-12-27", total_pages: 1 },
      { day: "2026-12-28", total_pages: 2 },
      { day: "2026-12-29", total_pages: 1 },
    ], 7);

    expect(plan.requests).toEqual([
      { day: "2026-12-26", page: 1 },
      { day: "2026-12-27", page: 1 },
      { day: "2026-12-28", page: 1 },
      { day: "2026-12-29", page: 1 },
      { day: "2026-12-26", page: 2 },
      { day: "2026-12-28", page: 2 },
      { day: "2026-12-26", page: 3 },
    ]);
    expect(plan.pages_total).toBe(8);
    expect(plan.pagination_complete).toBe(false);
  });

  it("marks the window complete only when every date's pages were fetched", () => {
    const plan = buildApiFootballOddsPagePlan([
      { day: "2026-12-26", total_pages: 2 },
      { day: "2026-12-27", total_pages: 1 },
    ], 3);

    expect(plan.requests).toEqual([
      { day: "2026-12-26", page: 1 },
      { day: "2026-12-27", page: 1 },
      { day: "2026-12-26", page: 2 },
    ]);
    expect(plan.pagination_complete).toBe(true);
  });

  it("never exceeds the request budget and marks unqueried dates incomplete", () => {
    const plan = buildApiFootballOddsPagePlan([
      { day: "2026-12-26", total_pages: 2 },
      { day: "2026-12-27", total_pages: 2 },
      { day: "2026-12-28", total_pages: 2 },
    ], 2);

    expect(plan.requests).toHaveLength(2);
    expect(plan.pagination_complete).toBe(false);
  });
});
