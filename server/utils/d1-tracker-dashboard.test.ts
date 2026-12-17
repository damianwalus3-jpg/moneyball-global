import { describe, expect, it } from "vitest";
import {
  buildDashboardHitRates,
  buildDashboardSelectedPicks,
  countDashboardCandidates,
  isDashboardModelVersion,
  type D1DashboardPredictionRow,
} from "./d1-tracker-dashboard";
import type { Match } from "../../src/lib/types";

const match = (overrides: Partial<Match> = {}): Match => ({
  id: "m1",
  owner_id: "owner",
  scan_run_id: null,
  external_id: "fixture-1",
  source: "API-Football",
  competition: "Premier League",
  country: "England",
  gender: "men",
  home_team: "Arsenal",
  away_team: "Chelsea",
  kickoff_at: "2026-12-17T20:00:00.000Z",
  kickoff_date: "2026-12-17",
  status: "scheduled",
  created_at: "2026-12-17T10:00:00.000Z",
  updated_at: "2026-12-17T10:00:00.000Z",
  league: "Premier League",
  ...overrides,
});

const prediction = (overrides: Partial<D1DashboardPredictionRow> = {}): D1DashboardPredictionRow => ({
  id: "p1",
  match_id: "m1",
  model_version: "MONEYBALL GLOBAL 3.8",
  market: "1X2",
  selection: "1",
  probability: 66,
  odds: 1.8,
  settlement_status: "pending",
  verdict: "WYBRANY",
  created_at: "2026-12-17T10:00:00.000Z",
  rationale: "Forma i przewaga własnego boiska",
  confidence: "HIGH",
  data_coverage: "{\"matches\":4}",
  ...overrides,
});

describe("D1 Tracker dashboard cutover", () => {
  it("uses the canonical model versions without legacy model rows", () => {
    expect(isDashboardModelVersion("MONEYBALL GLOBAL 3.8")).toBe(true);
    expect(isDashboardModelVersion("MANUAL · user pick")).toBe(true);
    expect(isDashboardModelVersion("OLD MODEL")).toBe(false);
  });

  it("counts unique future European matches only when probability is strictly above 65%", () => {
    const rows = [
      prediction({ id: "p1", probability: 65 }),
      prediction({ id: "p2", probability: 65.01, market: "GOALS", selection: "OVER_2.5" }),
      prediction({ id: "p3", probability: 80, market: "DOUBLE_CHANCE", selection: "1X" }),
      prediction({ id: "p4", probability: 90, match_id: "finished" }),
      prediction({ id: "p5", probability: 90, model_version: "OLD MODEL" }),
    ];
    const matches = [
      match(),
      match({ id: "finished", status: "finished" }),
    ];
    expect(countDashboardCandidates(rows, matches, Date.parse("2026-12-17T12:00:00.000Z"))).toBe(1);
  });

  it("returns selected picks in kickoff order, latest identity only, with verified score and parsed coverage", () => {
    const rows = [
      prediction({ id: "older", created_at: "2026-12-17T08:00:00.000Z", data_coverage: null }),
      prediction({ id: "newer", created_at: "2026-12-17T09:00:00.000Z", rationale: "Nowszy model" }),
      prediction({ id: "other-match", match_id: "m2" }),
    ];
    const matches = [
      match(),
      match({ id: "m2", home_team: "Brugge", away_team: "Gent", country: "Belgium", competition: "First Division A", kickoff_at: "2026-12-17T18:00:00.000Z" }),
    ];
    const picks = buildDashboardSelectedPicks(rows, matches, [
      { match_id: "m1", home_score: 2, away_score: 1, verified: 1 },
      { match_id: "m2", home_score: 0, away_score: 0, verified: 0 },
    ], "2026-12-17");
    expect(picks.map((pick) => pick.prediction_id)).toEqual(["newer", "other-match"]);
    expect(picks[0]?.home_score).toBe(2);
    expect(picks[0]?.data_coverage).toEqual({ matches: 4 });
    expect(picks[1]?.home_score).toBeNull();
  });

  it("aggregates hit rates only for eligible European matches", () => {
    const rates = buildDashboardHitRates([
      { match_id: "eu", market: "1X2", won: 7, lost: 3 },
      { match_id: "outside", market: "1X2", won: 100, lost: 0 },
      { match_id: "eu", market: "GOALS", won: 2, lost: 2 },
    ], new Set(["eu"]));
    expect(rates["1X2"]).toEqual({ won: 7, settled: 10, rate: 70 });
    expect(rates["GOALS"]).toEqual({ won: 2, settled: 4, rate: 50 });
  });
});
