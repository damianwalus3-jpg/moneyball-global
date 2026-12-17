import { describe, expect, it } from "vitest";
import { buildD1ResultsPage } from "./d1-results-page";

const now = new Date("2026-12-17T12:00:00.000Z");
const match = (id: string, kickoff: string, status = "finished") => ({
  id, owner_id: "owner-1", kickoff_at: kickoff, status,
  home_team: "Team " + id, away_team: "Opponent", competition: "Premier League", league: "Premier League",
});
const pick = (id: string, matchId: string, verdict: string, group = "MAIN") => ({
  id, owner_id: "owner-1", match_id: matchId, model_version: "MONEYBALL GLOBAL 3.8",
  verdict, group_name: group, created_at: "2026-12-17T10:00:00.000Z",
  settlement_status: "pending", market: "1X2", selection: "1",
});

describe("D1 results page builder", () => {
  const matches = [
    match("m-1", "2026-12-17T11:00:00.000Z"),
    match("m-2", "2026-12-17T09:00:00.000Z"),
    match("m-3", "2026-12-17T08:00:00.000Z", "scheduled"),
    match("m-old", "2026-12-10T08:00:00.000Z"),
  ];
  const predictions = [
    pick("p-1", "m-1", "WYBRANY"),
    pick("p-2", "m-1", "ODRZUCONY", "JACKPOT"),
    pick("p-3", "m-2", "ODRZUCONY"),
    { ...pick("p-inactive", "m-3", "WYBRANY"), model_version: "ARCHIVE MODEL" },
  ];
  const results = [
    { id: "r-1", match_id: "m-1", verified: 1, created_at: "2026-12-17T11:30:00.000Z" },
    { id: "r-2", match_id: "m-2", verified: 0, created_at: "2026-12-17T10:30:00.000Z" },
  ];

  it("builds active-model rows and aggregate counts across all matching fixtures", () => {
    const page = buildD1ResultsPage({
      matches, predictions, results, filter: "all", search: "", cursor: null, now,
    });
    expect(page.rows.map((row) => row.match["id"])).toEqual(["m-1", "m-2"]);
    expect(page.matches_count).toBe(2);
    expect(page.picks_count).toBe(3);
    expect(page.selected_picks).toBe(1);
    expect(page.verified).toBe(1);
    expect(page.needs_result).toBe(1);
    expect(page.rows[0]?.picks).toHaveLength(2);
  });

  it("applies the final, rejected and jackpot filters", () => {
    expect(buildD1ResultsPage({ matches, predictions, results, filter: "final", search: "", cursor: null, now }).rows.map((r) => r.match["id"])).toEqual(["m-1"]);
    expect(buildD1ResultsPage({ matches, predictions, results, filter: "rejected", search: "", cursor: null, now }).rows.map((r) => r.match["id"])).toEqual(["m-1", "m-2"]);
    expect(buildD1ResultsPage({ matches, predictions, results, filter: "jackpot", search: "", cursor: null, now }).rows.map((r) => r.match["id"])).toEqual(["m-1"]);
  });

  it("supports search and stable descending keyset pagination", () => {
    const first = buildD1ResultsPage({
      matches, predictions, results, filter: "all", search: "Opponent", cursor: null, now, pageSize: 1,
    });
    expect(first.rows.map((r) => r.match["id"])).toEqual(["m-1"]);
    expect(first.has_more).toBe(true);
    expect(first.next_cursor).toEqual({ kickoff_at: "2026-12-17T11:00:00.000Z", id: "m-1" });

    const next = buildD1ResultsPage({
      matches, predictions, results, filter: "all", search: "Opponent",
      cursor: first.next_cursor, now, pageSize: 1,
    });
    expect(next.rows.map((r) => r.match["id"])).toEqual(["m-2"]);
    expect(next.has_more).toBe(false);
  });

  it("does not include fixtures outside the 72-hour history / 24-hour future window", () => {
    const page = buildD1ResultsPage({
      matches: [...matches, match("m-future", "2026-12-19T13:00:00.000Z")],
      predictions: [...predictions, pick("p-future", "m-future", "WYBRANY")],
      results, filter: "all", search: "", cursor: null, now,
    });
    expect(page.rows.map((r) => r.match["id"])).toEqual(["m-1", "m-2"]);
  });
});
