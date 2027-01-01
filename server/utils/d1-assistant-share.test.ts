import { describe, expect, it } from "vitest";
import { buildAssistantSharePayload } from "./d1-assistant-share";

describe("EUROPA assistant share payload", () => {
  it("exports exact bookmaker/timestamp evidence while excluding credentials and financial data", () => {
    const report = buildAssistantSharePayload({
      date: "2027-01-01",
      generatedAt: "2027-01-01T22:30:00.000Z",
      scan: {
        id: "scan-123",
        source: "API-Football Europe + D1 Poisson",
        scan_date: "2027-01-01",
        status: "completed",
        started_at: "2027-01-01T22:00:00.000Z",
        completed_at: "2027-01-01T22:01:00.000Z",
        matches_found: 1,
        notes: "must-not-export",
        owner_id: "must-not-export",
      },
      matches: [{
        id: "match-1",
        external_id: "fixture-77",
        source: "API-Football",
        country: "Belgium",
        competition: "Pro League",
        gender: "men",
        home_team: "Home FC",
        away_team: "Away FC",
        kickoff_at: "2027-01-01T20:00:00.000Z",
        status: "NS",
        owner_id: "must-not-export",
        private_note: "must-not-export",
      }],
      predictions: [{
        id: "prediction-1",
        match_id: "match-1",
        model_version: "EUROPA-V1",
        market: "1X2",
        selection: "1",
        probability: 70,
        confidence: "HIGH",
        verdict: "ODRZUCONY",
        rationale: "Historia drużyn i model Poisson.",
        created_at: "2027-01-01T22:00:00.000Z",
        odds: 1.65,
        rejection_reason: "EXPECTED_VALUE_TOO_LOW",
        decision_status: "REJECTED",
        email: "private@example.invalid",
        bankroll: 91.6,
        data_coverage: {
          decision_quote_status: "CONFIRMED_PREMATCH",
          decision_quote_id: "obs-unibet-1",
          decision_quote_odds: 1.65,
          decision_quote_source: "API-Football",
          decision_quote_bookmaker: "Unibet",
          decision_quote_captured_at: "2027-01-01T21:50:00.000Z",
          decision_quote_provider_polled_at: "2027-01-01T21:49:50.000Z",
          decision_quote_price_timestamp: "2027-01-01T21:49:40.000Z",
          decision_quote_phase: "prematch",
          decision_quote_suspended: false,
          decision_quote_options: [{
            id: "obs-unibet-1",
            odds: 1.65,
            provider: "API-Football",
            bookmaker: "Unibet",
            phase: "prematch",
            suspended: false,
            mapped_market: "1X2",
            mapped_selection: "1",
            captured_at: "2027-01-01T21:50:00.000Z",
            provider_polled_at: "2027-01-01T21:49:50.000Z",
            price_timestamp: "2027-01-01T21:49:40.000Z",
            api_football_key: "must-not-export",
            owner_id: "must-not-export",
          }],
          api_football_key: "must-not-export",
          session_cookie: "must-not-export",
          email: "must-not-export",
          bankroll: 91.6,
          coupon: { id: "must-not-export" },
        },
      }],
    });

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("must-not-export");
    expect(serialized).not.toContain("private@example.invalid");
    expect(serialized).not.toContain("91.6");
    expect(serialized).not.toContain("coupon_id");
    expect(report["privacy"]).toMatchObject({
      api_key_included: false,
      session_cookie_included: false,
      account_identity_included: false,
      coupons_included: false,
      bankroll_or_finance_included: false,
      read_only: true,
      expires_after_minutes: 15,
    });
    expect(report["summary"]).toMatchObject({
      fixtures_in_report: 1,
      predictions_in_report: 1,
      predictions_with_decision_quote: 1,
      predictions_with_retry_quote: 0,
      predictions_with_initial_locked_quote: 0,
      decision_quote_records_by_bookmaker: { Unibet: 1 },
      retry_quote_records_by_bookmaker: {},
      initial_locked_quote_records_by_bookmaker: {},
      truncated: false,
    });
    const prediction = (report["predictions"] as Array<Record<string, unknown>>)[0]!;
    expect(prediction).toMatchObject({
      match_id: "match-1",
      market: "1X2",
      selection: "1",
      rejection_reason: "EXPECTED_VALUE_TOO_LOW",
    });
    const coverage = prediction["data_coverage"] as Record<string, unknown>;
    expect(coverage).toMatchObject({
      decision_quote_bookmaker: "Unibet",
      decision_quote_provider_polled_at: "2027-01-01T21:49:50.000Z",
    });
    const options = coverage["decision_quote_options"] as Array<Record<string, unknown>>;
    expect(options[0]).toMatchObject({
      id: "obs-unibet-1",
      bookmaker: "Unibet",
      odds: 1.65,
      provider_polled_at: "2027-01-01T21:49:50.000Z",
    });
    expect(options[0]).not.toHaveProperty("api_football_key");
    expect(coverage).not.toHaveProperty("session_cookie");
  });

  it("bounds the shared match and prediction lists", () => {
    const report = buildAssistantSharePayload({
      date: "2027-01-01",
      generatedAt: "2027-01-01T22:30:00.000Z",
      scan: { status: "completed" },
      matches: Array.from({ length: 101 }, (_, index) => ({ id: "m-" + index })),
      predictions: Array.from({ length: 101 }, (_, index) => ({ id: "p-" + index })),
    });
    expect((report["matches"] as unknown[])).toHaveLength(100);
    expect((report["predictions"] as unknown[])).toHaveLength(100);
    expect((report["summary"] as Record<string, unknown>)["truncated"]).toBe(true);
  });
});
