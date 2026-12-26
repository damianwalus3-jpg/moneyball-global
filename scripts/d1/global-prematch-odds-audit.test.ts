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

  it("audits today plus the next six Brussels calendar dates, excluding the eighth date", () => {
    const fixtureRows = (key: string, matchId: string, providerId: string, kickoff: string) =>
      ["1", "X", "2"].map((selection, i) => ({
        ...base,
        id: key + "-" + i,
        match_id: matchId,
        provider_fixture_id: providerId,
        kickoff_at: kickoff,
        mapped_selection: selection,
      }));
    const rows = [
      ...fixtureRows("today", "today-match", "9011", "2026-12-23T20:00:00.000Z"),
      ...fixtureRows("tomorrow", "tomorrow-match", "9010", "2026-12-24T12:00:00.000Z"),
      ...fixtureRows("last-in-window", "last-match", "9012", "2026-12-29T20:00:00.000Z"),
      ...fixtureRows("outside-window", "outside-match", "9013", "2026-12-30T12:00:00.000Z"),
    ];
    const result = auditGlobalPrematchQuotes(rows, now);
    expect(result.counts.global_scheduled_fixtures_today).toBe(1);
    expect(result.counts.global_scheduled_fixtures_in_window).toBe(3);
    expect(result.counts.fresh_global_fixtures).toBe(3);
    expect(result.counts.complete_1x2_fixture_provider_bookmaker_triplets).toBe(3);
    expect(result.counts.rejected_global_fixture_counts.kickoff_outside_seven_day_window).toBe(1);
    expect(result.audit_window).toMatchObject({
      brussels_day: "2026-12-23",
      end_day_exclusive: "2026-12-30",
      horizon_days: 7,
    });
    expect(result.gate).toBe("PASS");
  });

  it("normalizes Brussels calendar windows across New Year and the spring DST boundary", () => {
    const yearEnd = auditGlobalPrematchQuotes([], Date.parse("2026-12-31T12:00:00.000Z"));
    expect(yearEnd.audit_window).toMatchObject({
      brussels_day: "2026-12-31",
      end_day_exclusive: "2027-01-07",
      horizon_days: 7,
    });

    const springDst = auditGlobalPrematchQuotes([], Date.parse("2027-03-25T12:00:00.000Z"));
    expect(springDst.audit_window).toMatchObject({
      brussels_day: "2027-03-25",
      end_day_exclusive: "2027-04-01",
      horizon_days: 7,
    });
  });

  it("excludes a match whose kickoff has passed even when the provider still labels it scheduled", () => {
    const rows = ["1", "X", "2"].map((selection, index) => ({
      ...base,
      id: "late-" + index,
      match_id: "late-match",
      provider_fixture_id: "9012",
      kickoff_at: "2026-12-23T11:59:59.000Z",
      match_status: "scheduled",
      mapped_selection: selection,
    }));
    const result = auditGlobalPrematchQuotes(rows, now);
    expect(result.counts.global_distinct_fixtures_in_query).toBe(1);
    expect(result.counts.global_scheduled_fixtures_today).toBe(0);
    expect(result.counts.rejected_global_fixture_counts.kickoff_not_future).toBe(1);
    expect(result.counts.fresh_valid_quote_rows_in_window).toBe(0);
  });

  it("allows older historical price timestamps only for OddsPapi, while requiring fresh capture and provider-poll times", () => {
    const rows = ["1", "X", "2"].map((selection, index) => ({
      ...base,
      id: "oddspapi-" + index,
      provider: "OddsPapi-Historical",
      price_timestamp: "2026-12-22T00:00:00.000Z",
      mapped_selection: selection,
    }));
    const valid = auditGlobalPrematchQuotes(rows, now);
    expect(valid.counts.fresh_valid_quote_rows_in_window).toBe(3);
    expect(valid.counts.complete_1x2_fixture_provider_bookmaker_triplets).toBe(1);

    const staleCapture = auditGlobalPrematchQuotes(rows.map(row => ({
      ...row,
      captured_at: "2026-12-23T05:00:00.000Z",
    })), now);
    expect(staleCapture.counts.fresh_valid_quote_rows_in_window).toBe(0);
    expect(staleCapture.rejection_counts.stale_capture_timestamp).toBe(3);
  });

  it("breaks stale quote prices down by provider without relaxing freshness", () => {
    const rows = [
      ...["1", "X", "2"].map((selection, index) => ({
        ...base,
        id: "api-football-stale-" + index,
        provider: "API-Football",
        mapped_selection: selection,
        price_timestamp: "2026-12-22T00:00:00.000Z",
        captured_at: "2026-12-23T11:50:00.000Z",
        provider_polled_at: "2026-12-23T11:50:00.000Z",
      })),
      ...["1", "X", "2"].map((selection, index) => ({
        ...base,
        id: "oddspapi-current-" + index,
        match_id: "match-2",
        provider_fixture_id: "9002",
        provider: "OddsPapi",
        mapped_selection: selection,
        price_timestamp: "2026-12-22T00:00:00.000Z",
        captured_at: "2026-12-23T11:55:00.000Z",
        provider_polled_at: "2026-12-23T11:55:00.000Z",
      })),
    ];
    const result = auditGlobalPrematchQuotes(rows, now);
    expect(result.counts.fresh_valid_quote_rows_in_window).toBe(3);
    expect(result.provider_diagnostics["API-Football"]).toMatchObject({
      rows_considered: 3,
      accepted_rows: 0,
      rejected_by_reason: { stale_price_timestamp: 3 },
      price_age_over_24h: 3,
    });
    expect(result.provider_diagnostics["OddsPapi"]).toMatchObject({
      rows_considered: 3,
      accepted_rows: 3,
      rejected_by_reason: {},
      price_age_over_24h: 3,
    });
    expect(result.gate).toBe("PARTIAL_INSUFFICIENT_GLOBAL_FIXTURE_COVERAGE");
  });

  it("reports capture, provider-poll and price ages separately for each provider", () => {
    const rows = [{
      ...base,
      id: "age-diagnostics",
      mapped_selection: "1",
      captured_at: "2026-12-22T10:00:00.000Z",
      provider_polled_at: "2026-12-23T11:50:00.000Z",
      price_timestamp: "2026-12-25T11:45:00.000Z",
    }];
    const result = auditGlobalPrematchQuotes(rows, now);
    const diagnostic = result.provider_diagnostics["API-Football"];
    expect(diagnostic.capture_age).toMatchObject({ count: 1, median_ms: 26 * 60 * 60 * 1000 });
    expect(diagnostic.provider_poll_age).toMatchObject({ count: 1, median_ms: 10 * 60 * 1000 });
    expect(diagnostic.price_timestamp_age).toMatchObject({ count: 1, median_ms: 15 * 60 * 1000 });
    expect(diagnostic.rejected_by_reason.stale_capture_timestamp).toBe(1);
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

  it("counts NS and TBD status aliases for today but never includes live or finished rows", () => {
    const rows = [
      ...["1","X","2"].map((selection,i) => ({
        ...base,id:"ns-"+i,match_id:"ns-match",provider_fixture_id:"9101",
        match_status:"NS",kickoff_at:"2026-12-23T21:00:00.000Z",mapped_selection:selection,
      })),
      ...["1","X","2"].map((selection,i) => ({
        ...base,id:"tbd-"+i,match_id:"tbd-match",provider_fixture_id:"9102",
        match_status:"TBD",kickoff_at:"2026-12-23T22:00:00.000Z",mapped_selection:selection,
      })),
      ...["1","X","2"].map((selection,i) => ({
        ...base,id:"live-"+i,match_id:"live-match",provider_fixture_id:"9103",
        match_status:"live",kickoff_at:"2026-12-23T22:30:00.000Z",mapped_selection:selection,
      })),
    ];
    const result = auditGlobalPrematchQuotes(rows, now);
    expect(result.counts.global_distinct_fixtures_in_query).toBe(3);
    expect(result.counts.global_scheduled_fixtures_today).toBe(2);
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
