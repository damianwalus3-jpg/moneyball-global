import { describe, expect, it } from "vitest";
import { auditGlobalPrematchQuotes, isGlobalPrematchStatus } from "./global-prematch-odds-audit";

const now = Date.parse("2026-12-23T12:00:00.000Z");
const base = {
  provider: "API-Football",
  provider_fixture_id: "9001",
  bookmaker: "Bwin",
  odds: 2.1,
  suspended: 0,
  phase: "prematch",
  captured_at: "2026-12-23T11:50:00.000Z",
  provider_polled_at: "2026-12-23T11:50:00.000Z",
  price_timestamp: "2026-12-23T11:45:00.000Z",
  mapped_market: "1X2",
  match_id: "match-1",
  match_source: "API-Football",
  country: "United States",
  competition: "Major League Soccer",
  gender: "men",
  home_team: "Inter Miami",
  away_team: "LA Galaxy",
  kickoff_at: "2026-12-23T20:00:00.000Z",
  match_status: "scheduled",
};

describe("GLOBAL prematch status aliases", () => {
  it.each(["scheduled", "NS", "not_started", "not started", "TBD", "time_to_be_defined"])(
    "accepts explicit prematch status %s",
    (status) => expect(isGlobalPrematchStatus(status)).toBe(true),
  );

  it.each(["", "unknown", "live", "inplay", "1H", "HT", "FT", "finished", "postponed", "cancelled"])(
    "rejects non-prematch or unknown status %s",
    (status) => expect(isGlobalPrematchStatus(status)).toBe(false),
  );
});

describe("GLOBAL prematch odds audit", () => {
  it("counts a fresh complete 1X2 triplet for the same canonical fixture/bookmaker", () => {
    const rows = ["1", "X", "2"].map((selection, i) => ({
      ...base, id: "quote-" + i, mapped_selection: selection,
    }));
    const result = auditGlobalPrematchQuotes(rows, now);
    expect(result.gate).toBe("PARTIAL_INSUFFICIENT_GLOBAL_FIXTURE_COVERAGE");
    expect(result.counts.fresh_valid_quote_rows_in_window).toBe(3);
    expect(result.counts.complete_1x2_fixture_provider_bookmaker_triplets).toBe(1);
  });

  it("includes scheduled GLOBAL fixtures later in the seven-day window but excludes fixtures beyond it", () => {
    const rows = ["1", "X", "2"].map((selection, i) => ({
      ...base,
      id: "future-" + i,
      match_id: "future-match",
      provider_fixture_id: "9010",
      kickoff_at: "2026-12-28T12:00:00.000Z",
      mapped_selection: selection,
    })).concat(["1", "X", "2"].map((selection, i) => ({
      ...base,
      id: "outside-" + i,
      match_id: "outside-match",
      provider_fixture_id: "9020",
      kickoff_at: "2027-01-02T12:00:00.000Z",
      mapped_selection: selection,
    })));
    const result = auditGlobalPrematchQuotes(rows, now);
    expect(result.counts.global_scheduled_fixtures_next_7_days).toBe(1);
    expect(result.counts.fresh_global_fixtures).toBe(1);
    expect(result.counts.complete_1x2_fixture_provider_bookmaker_triplets).toBe(1);
    expect(result.audit_window.horizon_days).toBe(7);
  });

  it("fails closed for stale, suspended, missing-bookmaker, women, youth and unknown-country rows", () => {
    const rows = [
      { ...base, id:"stale", mapped_selection:"1", captured_at:"2026-12-23T05:00:00.000Z" },
      { ...base, id:"suspended", mapped_selection:"X", suspended:1 },
      { ...base, id:"no-book", mapped_selection:"2", bookmaker:"" },
      { ...base, id:"women", match_id:"women", gender:"women", home_team:"Arsenal Women", away_team:"Chelsea Women", mapped_selection:"1" },
      { ...base, id:"unknown", country:"Atlantis", mapped_selection:"X" },
      { ...base, id:"u21", home_team:"Inter Miami U21", mapped_selection:"2" },
    ];
    const result = auditGlobalPrematchQuotes(rows, now);
    expect(result.gate).toBe("BLOCKED_NO_FRESH_GLOBAL_PREMATCH_QUOTES");
    expect(result.counts.fresh_valid_quote_rows_in_window).toBe(0);
  });

  it("counts NS and TBD status aliases as upcoming but never includes live or finished rows", () => {
    const rows = [
      ...["1","X","2"].map((selection,i) => ({
        ...base,id:"ns-"+i,match_id:"ns-match",provider_fixture_id:"9101",
        match_status:"NS",kickoff_at:"2026-12-28T12:00:00.000Z",mapped_selection:selection,
      })),
      ...["1","X","2"].map((selection,i) => ({
        ...base,id:"tbd-"+i,match_id:"tbd-match",provider_fixture_id:"9102",
        match_status:"TBD",kickoff_at:"2026-12-29T12:00:00.000Z",mapped_selection:selection,
      })),
      ...["1","X","2"].map((selection,i) => ({
        ...base,id:"live-"+i,match_id:"live-match",provider_fixture_id:"9103",
        match_status:"live",kickoff_at:"2026-12-28T12:00:00.000Z",mapped_selection:selection,
      })),
    ];
    const result = auditGlobalPrematchQuotes(rows, now);
    expect(result.counts.global_distinct_fixtures_in_query).toBe(3);
    expect(result.counts.global_scheduled_fixtures_next_7_days).toBe(2);
    expect(result.counts.global_fixture_status_counts).toEqual({ ns: 1, tbd: 1, live: 1 });
    expect(result.counts.rejected_global_fixture_counts.status_not_prematch).toBe(1);
    expect(result.counts.fresh_global_fixtures).toBe(2);
    expect(result.counts.complete_1x2_fixture_provider_bookmaker_triplets).toBe(2);
  });

  it("requires three eligible current fixtures and three separate 1X2 triplets for full G4 readiness", () => {
    const rows = Array.from({length:3}, (_, fixtureIndex) =>
      ["1", "X", "2"].map((selection, i) => ({
        ...base,
        id: "q-" + fixtureIndex + "-" + i,
        match_id: "match-" + fixtureIndex,
        provider_fixture_id: String(9001 + fixtureIndex),
        home_team: "Home " + fixtureIndex,
        away_team: "Away " + fixtureIndex,
        mapped_selection: selection,
      })),
    ).flat();
    const result = auditGlobalPrematchQuotes(rows, now);
    expect(result.gate).toBe("PASS");
    expect(result.counts.fresh_global_fixtures).toBe(3);
    expect(result.counts.complete_1x2_fixture_provider_bookmaker_triplets).toBe(3);
  });
});
