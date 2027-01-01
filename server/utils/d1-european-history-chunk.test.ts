import { describe, expect, it } from "vitest";
import {
  D1_EUROPEAN_HISTORY_IMPORT_CHUNK_MAX,
  normalizeD1EuropeanHistoryChunk,
} from "./d1-european-history-chunk";

const NOW = Date.parse("2027-01-01T12:00:00.000Z");

function row(overrides: Record<string, unknown> = {}) {
  return {
    external_id: "fixture-1",
    country: "England",
    competition: "Premier League",
    league_type: "League",
    home_team: "Arsenal",
    away_team: "Chelsea",
    kickoff_at: "2026-12-10T20:00:00.000Z",
    home_score: 2,
    away_score: 1,
    ...overrides,
  };
}

describe("bounded EUROPA history import chunk", () => {
  it("keeps only finished, valid senior European results from 2025 onward", () => {
    const result = normalizeD1EuropeanHistoryChunk([
      row(),
      row({ external_id: "too-old", kickoff_at: "2024-12-31T20:00:00.000Z" }),
      row({ external_id: "future", kickoff_at: "2027-01-02T20:00:00.000Z" }),
      row({ external_id: "bad-score", home_score: -1 }),
      row({ external_id: "same-team", away_team: "Arsenal" }),
      row({ external_id: "youth", home_team: "Arsenal U21" }),
      row({ external_id: "other-region", country: "Japan", competition: "J1 League" }),
    ], NOW);

    expect(result.fixtures_received).toBe(7);
    expect(result.eligible_fixtures).toBe(1);
    expect([...result.rows.keys()]).toEqual(["fixture-1"]);
  });

  it("deduplicates the same provider fixture ID inside a chunk", () => {
    const result = normalizeD1EuropeanHistoryChunk([
      row({ home_score: 1 }),
      row({ home_score: 3 }),
    ], NOW);

    expect(result.eligible_fixtures).toBe(1);
    expect(result.rows.get("fixture-1")?.home_score).toBe(3);
  });

  it("rejects oversized batches before any persistence call", () => {
    expect(() => normalizeD1EuropeanHistoryChunk(
      Array.from({ length: D1_EUROPEAN_HISTORY_IMPORT_CHUNK_MAX + 1 }, (_, index) =>
        row({ external_id: "fixture-" + index }),
      ),
      NOW,
    )).toThrow("D1_EUROPEAN_HISTORY_CHUNK_INVALID");
  });
});
