import { describe, expect, it } from "vitest";
import { normalizeAutomaticCouponDiagnostics } from "./automatic-coupon-report";

describe("normalizeAutomaticCouponDiagnostics", () => {
  it("fills diagnostic groups missing from reports persisted by older app versions", () => {
    const normalized = normalizeAutomaticCouponDiagnostics({
      gate_counts: { raw_probability: 3 },
      by_coupon_type: { MAIN: { evaluated: 8, eligible: 2, ELIGIBLE: 2 } },
      persisted_coupons: 1,
      persisted_legs: 3,
    });

    expect(normalized.selection_ranking).toEqual({
      method: "CONSERVATIVE_EV_V1",
      candidates_with_two_bookmakers: 0,
      candidates_without_reliable_market: 0,
      top_candidates: [],
    });
    expect(normalized.odds_movement).toEqual({
      status: "NOT_LOADED",
      observation_count: 0,
      movement_series_count: 0,
      clv_qualified_count: 0,
      top_movements: [],
    });
    expect(normalized.by_coupon_type.MAIN).toEqual({ evaluated: 8, eligible: 2, ELIGIBLE: 2 });
    expect(normalized.by_coupon_type.MEGA).toEqual({ evaluated: 0, eligible: 0 });
    expect(normalized.gate_counts).toEqual({ raw_probability: 3 });
    expect(normalized.persisted_coupons).toBe(1);
    expect(normalized.persisted_legs).toBe(3);
  });

  it("returns a complete safe shape for null, malformed or empty cached values", () => {
    for (const input of [null, undefined, "invalid", [], { selection_ranking: null, odds_movement: [] }]) {
      const normalized = normalizeAutomaticCouponDiagnostics(input);
      expect(normalized.selection_ranking.candidates_with_two_bookmakers).toBe(0);
      expect(normalized.selection_ranking.top_candidates).toEqual([]);
      expect(normalized.odds_movement.top_movements).toEqual([]);
      expect(normalized.by_coupon_type.TADZIA).toEqual({ evaluated: 0, eligible: 0 });
    }
  });

  it("preserves valid current ranking and odds-movement fields", () => {
    const normalized = normalizeAutomaticCouponDiagnostics({
      selection_ranking: {
        candidates_with_two_bookmakers: 4,
        candidates_without_reliable_market: 2,
        top_candidates: [{
          match_id: "m1", fixture_label: "Home - Away", competition: null, kickoff_at: null,
          market: "1X2", selection: "1", model_probability_percent: 70,
          market_fair_probability_percent: 65, market_edge_percentage_points: 5,
          market_bookmaker_snapshots: 2, bookmaker: "Bwin", odds: 1.8, raw_ev_percent: 26,
          conservative_probability_percent: 68, conservative_ev_percent: 22.4,
          disagreement_haircut_percentage_points: 2,
        }],
      },
      odds_movement: {
        status: "LOADED",
        observation_count: 11,
        movement_series_count: 5,
        clv_qualified_count: 3,
        top_movements: [{
          match_id: "m1", fixture_label: "Home - Away", competition: null, provider: "API",
          bookmaker: "Bwin", market: "1X2", selection: "1", observations: 2,
          opening_odds: 1.8, latest_odds: 1.7, movement_percent: -5.56,
          movement_direction: "DOWN", opening_captured_at: "2026-01-01T10:00:00Z",
          latest_captured_at: "2026-01-01T11:00:00Z", clv_percent: 5.88,
          clv_status: "QUALIFIED",
        }],
      },
    });

    expect(normalized.selection_ranking.candidates_with_two_bookmakers).toBe(4);
    expect(normalized.selection_ranking.top_candidates).toHaveLength(1);
    expect(normalized.odds_movement.status).toBe("LOADED");
    expect(normalized.odds_movement.observation_count).toBe(11);
    expect(normalized.odds_movement.top_movements).toHaveLength(1);
  });
});
