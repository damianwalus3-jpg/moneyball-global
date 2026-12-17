import { describe, expect, it } from "vitest";
import { buildD1PredictionPage, isCurrentD1Model } from "./d1-prediction-page";
import type { Match, Prediction } from "../../src/lib/types";

const match = (id: string, country = "England"): Match => ({
  id, owner_id: "owner", scan_run_id: null, external_id: id, source: "API-Football",
  competition: country === "England" ? "Premier League" : "First Division A",
  country, gender: "men", home_team: "Home " + id, away_team: "Away " + id,
  kickoff_at: "2026-12-17T20:00:00.000Z", kickoff_date: "2026-12-17",
  status: "scheduled", created_at: "2026-12-17T10:00:00.000Z",
  updated_at: "2026-12-17T10:00:00.000Z",
});

const row = (id: string, matchId: string, createdAt: string, changes: Record<string, unknown> = {}) => ({
  id, owner_id: "owner", match_id: matchId, model_version: "MONEYBALL GLOBAL 3.8",
  market: "1X2", selection: "1", probability: 70, confidence: "HIGH",
  verdict: "WYBRANY", rationale: "Forma", created_at: createdAt, group_name: "MAIN",
  odds: 1.8, settlement_status: "pending", verified: 0, note: null,
  data_source: "D1", data_coverage: "{\"verified_history\":true}", ...changes,
});

describe("D1 predictions page", () => {
  it("uses the established current-model scope and allows the full archive scope", () => {
    expect(isCurrentD1Model("MONEYBALL GLOBAL 3.8")).toBe(true);
    expect(isCurrentD1Model("MANUAL · user")).toBe(true);
    expect(isCurrentD1Model("legacy model")).toBe(false);
  });

  it("sorts shard rows globally, parses coverage, and returns visible matches only", () => {
    const matches = [match("m1"), match("m2", "Belgium")];
    const page = buildD1PredictionPage({
      predictions: [
        row("p1", "m1", "2026-12-17T08:00:00.000Z"),
        row("p2", "m2", "2026-12-17T09:00:00.000Z", { data_coverage: "{\"xg\":true}" }),
        row("old", "m1", "2026-12-17T07:00:00.000Z"),
      ],
      matches, market: "1X2", modelScope: "current", verdict: "all", cursor: null,
      counts: { total_count: 3, pending_count: 3, won: 2, settled: 3 }, pageSize: 2,
    });
    expect(page.rows.map((item) => item.id)).toEqual(["p2", "p1"]);
    expect(page.rows[0]?.data_coverage).toEqual({ xg: true });
    expect(page.matches.map((item) => item.id).sort()).toEqual(["m1", "m2"]);
    expect(page.has_more).toBe(true);
    expect(page.next_cursor?.id).toBe("p1");
    expect(page.total_count).toBe(3);
  });

  it("honours verdict, model scope, market, and keyset cursor filters", () => {
    const page = buildD1PredictionPage({
      predictions: [
        row("p1", "m1", "2026-12-17T09:00:00.000Z", { verdict: "WYBRANY" }),
        row("p2", "m1", "2026-12-17T08:00:00.000Z", { verdict: "ODRZUCONY" }),
        row("p3", "m1", "2026-12-17T07:00:00.000Z", { model_version: "legacy" }),
        row("p4", "m1", "2026-12-17T06:00:00.000Z", { market: "GOALS" }),
      ],
      matches: [match("m1")], market: "1X2", modelScope: "current", verdict: "WYBRANY",
      cursor: { created_at: "2026-12-17T10:00:00.000Z", id: "p0" },
      counts: { total_count: 1, pending_count: 1, won: 0, settled: 0 },
    });
    expect(page.rows.map((item) => item.id)).toEqual(["p1"]);
  });

  it("excludes out-of-scope matches even when their prediction row is present", () => {
    const page = buildD1PredictionPage({
      predictions: [row("p1", "m1", "2026-12-17T09:00:00.000Z")],
      matches: [match("m1", "United States")], market: "1X2",
      modelScope: "current", verdict: "all", cursor: null,
      counts: { total_count: 0, pending_count: 0, won: 0, settled: 0 },
    });
    expect(page.rows).toHaveLength(0);
    expect(page.matches).toHaveLength(0);
  });
});
