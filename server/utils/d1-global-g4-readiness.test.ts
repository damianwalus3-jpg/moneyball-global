import { describe, expect, it } from "vitest";
import { evaluateD1GlobalG4Readiness, type D1GlobalG4QuoteRow } from "./d1-global-g4-readiness";

const now = new Date("2026-12-26T12:00:00.000Z");
function rowsForFixture(matchId: string, fixtureId: string, kickoff: string): D1GlobalG4QuoteRow[] {
  return ["1", "X", "2"].map((selection, index) => ({
    id: matchId + "-" + index,
    match_id: matchId,
    provider: "PropLine",
    provider_fixture_id: fixtureId,
    bookmaker: "Bovada",
    odds: [2.2, 3.2, 3.1][index]!,
    suspended: 0,
    phase: "prematch",
    captured_at: "2026-12-26T11:55:00.000Z",
    provider_polled_at: "2026-12-26T11:55:00.000Z",
    price_timestamp: "2026-12-26T11:54:00.000Z",
    mapped_market: "1X2",
    mapped_selection: selection,
    country: "United States",
    competition: "Major League Soccer",
    gender: "men",
    home_team: "Inter Miami",
    away_team: "LA Galaxy",
    kickoff_at: kickoff,
    match_status: "scheduled",
  }));
}

describe("GLOBAL live G4 readiness for the guarded coupon writer", () => {
  it("passes only with three distinct upcoming Global fixtures and three full fresh 1X2 triplets", () => {
    const rows = [
      ...rowsForFixture("match-a", "101", "2026-12-27T18:00:00.000Z"),
      ...rowsForFixture("match-b", "102", "2026-12-28T18:00:00.000Z"),
      ...rowsForFixture("match-c", "103", "2026-12-29T18:00:00.000Z"),
    ];
    const diagnostic = evaluateD1GlobalG4Readiness(rows, now);
    console.log("GLOBAL_G4_TEST_DIAGNOSTIC", JSON.stringify(diagnostic));
    expect(diagnostic).toMatchObject({
      gate: "PASS",
      fresh_global_fixtures: 3,
      complete_1x2_triplets: 3,
      fixtures_with_complete_1x2_triplets: 3,
      fresh_quote_rows: 9,
      rejected_quote_rows: 0,
      rejected_quote_rows_by_reason: {},
    });
  });

  it("blocks when there are fewer than three fixtures even if one triplet is complete", () => {
    const rows = rowsForFixture("match-a", "101", "2026-12-27T18:00:00.000Z");
    expect(evaluateD1GlobalG4Readiness(rows, now).gate).toBe("PARTIAL");
  });

  it("does not combine selections across different bookmakers or providers", () => {
    const rows = rowsForFixture("match-a", "101", "2026-12-27T18:00:00.000Z")
      .map((row, index) => ({ ...row, bookmaker: index === 0 ? "Book A" : "Book B" }));
    const result = evaluateD1GlobalG4Readiness(rows, now);
    expect(result.complete_1x2_triplets).toBe(0);
    expect(result.gate).toBe("PARTIAL");
  });

  it("requires exact current fresh capture/poll snapshots and a non-future provider price timestamp", () => {
    const rows = [
      ...rowsForFixture("match-a", "101", "2026-12-27T18:00:00.000Z"),
      ...rowsForFixture("match-b", "102", "2026-12-28T18:00:00.000Z").map(row => ({
        ...row,
        provider_polled_at: "2026-12-26T05:00:00.000Z",
      })),
      ...rowsForFixture("match-c", "103", "2026-12-29T18:00:00.000Z").map(row => ({
        ...row,
        price_timestamp: "2026-12-26T12:01:00.000Z",
      })),
    ];
    const result = evaluateD1GlobalG4Readiness(rows, now);
    expect(result.gate).toBe("PARTIAL");
    expect(result.fresh_global_fixtures).toBe(1);
    expect(result.complete_1x2_triplets).toBe(1);
    expect(result.rejected_quote_rows).toBe(6);
  });

  it("accepts an older but non-future OddsPapi price timestamp only when current capture and poll are fresh", () => {
    const rows = [
      ...rowsForFixture("match-a", "101", "2026-12-27T18:00:00.000Z"),
      ...rowsForFixture("match-b", "102", "2026-12-28T18:00:00.000Z"),
      ...rowsForFixture("match-c", "103", "2026-12-29T18:00:00.000Z"),
    ].map(row => ({
      ...row,
      provider: "OddsPapi",
      price_timestamp: "2026-12-20T08:00:00.000Z",
    }));
    expect(evaluateD1GlobalG4Readiness(rows, now)).toMatchObject({
      gate: "PASS",
      fresh_global_fixtures: 3,
      complete_1x2_triplets: 3,
      rejected_quote_rows: 0,
      rejected_quote_rows_by_reason: {},
    });
  });

  it("excludes Europe, women, youth, live, finished and out-of-window fixtures", () => {
    const base = rowsForFixture("match-a", "101", "2026-12-27T18:00:00.000Z");
    const rows = [
      ...base.map(row => ({ ...row, country: "Belgium", competition: "Pro League" })),
      ...base.map(row => ({ ...row, match_id: "women", gender: "women", home_team: "Arsenal Women", away_team: "Chelsea Women" })),
      ...base.map(row => ({ ...row, match_id: "youth", home_team: "Inter Miami U21" })),
      ...base.map(row => ({ ...row, match_id: "live", match_status: "live" })),
      ...base.map(row => ({ ...row, match_id: "finished", match_status: "finished" })),
      ...base.map(row => ({ ...row, match_id: "outside", kickoff_at: "2027-01-03T18:00:00.000Z" })),
    ];
    const result = evaluateD1GlobalG4Readiness(rows, now);
    expect(result.gate).toBe("BLOCKED");
    expect(result.fresh_quote_rows).toBe(0);
  });

  it("accepts fresh named Open-Matchday 1X2 as live G4 coverage without changing G3 history policy", () => {
    const rows = [
      ...rowsForFixture("openmatchday-a", "om-event-101", "2026-12-27T18:00:00.000Z"),
      ...rowsForFixture("openmatchday-b", "om-event-102", "2026-12-28T18:00:00.000Z"),
      ...rowsForFixture("openmatchday-c", "om-event-103", "2026-12-29T18:00:00.000Z"),
    ].map(row => ({
      ...row,
      provider: "Open-Matchday",
      bookmaker: "BetVictor",
    }));
    expect(evaluateD1GlobalG4Readiness(rows, now)).toMatchObject({
      gate: "PASS",
      fresh_global_fixtures: 3,
      complete_1x2_triplets: 3,
      fixtures_with_complete_1x2_triplets: 3,
      fresh_quote_rows: 9,
      rejected_quote_rows: 0,
    });
  });

});
