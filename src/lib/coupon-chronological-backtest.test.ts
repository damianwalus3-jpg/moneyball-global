import { describe, expect, it } from "vitest";
import { runChronologicalCouponSelectionBacktest, type ChronologicalCouponBacktestRow } from "./coupon-chronological-backtest";

const baseDate = Date.parse("2026-01-01T00:00:00.000Z");
function rows(): ChronologicalCouponBacktestRow[] {
  return Array.from({ length: 10 * 10 }, (_, index) => {
    const day = Math.floor(index / 10);
    const kickoff = baseDate + day * 24 * 60 * 60_000 + 20 * 60 * 60_000;
    const kickoffAt = new Date(kickoff).toISOString();
    const createdAt = new Date(kickoff - 4 * 60 * 60_000).toISOString();
    const capturedAt = new Date(kickoff - 3 * 60 * 60_000).toISOString();
    const won = index % 4 !== 0;
    return {
      id: "p-" + index,
      match_id: "m-" + index,
      kickoff_at: kickoffAt,
      forecast_created_at: createdAt,
      created_at: createdAt,
      settled_at: new Date(kickoff + 3 * 60 * 60_000).toISOString(),
      market: "1X2",
      selection: "1",
      probability: 74,
      settlement_status: won ? "won" : "lost",
      verified: 1,
      source_class: "MODEL",
      competition: "Premier League",
      home_team: "Home " + index,
      away_team: "Away " + index,
      data_coverage: {
        fixture_scope: "europe",
        global_analysis_only: false,
        home_history_matches: 10,
        away_history_matches: 10,
        model_coverage: 75,
      },
      quote: {
        id: "q-" + index,
        odds: index % 3 === 0 ? 1.85 : 1.75,
        provider: "API-Football",
        bookmaker: "Bwin Belgium",
        phase: "prematch",
        suspended: false,
        mapped_market: "1X2",
        mapped_selection: "1",
        captured_at: capturedAt,
        provider_polled_at: capturedAt,
        price_timestamp: capturedAt,
      },
      market_fair_probability_percent: index % 2 === 0 ? 64 : 67,
      market_bookmaker_snapshots: 2,
    };
  });
}

describe("chronological coupon selection backtest", () => {
  it("uses 60/20/20 time-ordered dates and reports both strategies on untouched validation and holdout", () => {
    const result = runChronologicalCouponSelectionBacktest(rows());
    expect(result.status).toBe("COMPLETE");
    expect(result.methodology).toBe("CHRONOLOGICAL_60_20_20_WALK_FORWARD_V1");
    expect(result.split).toEqual({
      development_days: 6,
      validation_days: 2,
      untouched_holdout_days: 2,
    });
    expect(result.partitions.validation?.model_probability.selected_picks).toBeGreaterThan(0);
    expect(result.partitions.untouched_holdout?.conservative_ev.selected_picks).toBeGreaterThan(0);
    expect(result.leakage_controls.random_split).toBe(false);
    expect(result.leakage_controls.holdout_outcomes_used_for_calibration).toBe(false);
  });

  it("excludes unverified, low-coverage and not-yet-settled outcomes before calibration", () => {
    const input = rows();
    input[0]!.verified = 0;
    input[1]!.data_coverage = { fixture_scope: "europe", home_history_matches: 9, away_history_matches: 10, model_coverage: 90 };
    input[2]!.settled_at = new Date(baseDate + 19 * 60 * 60_000).toISOString();
    const result = runChronologicalCouponSelectionBacktest(input);
    expect(result.eligible_rows).toBe(97);
    expect(result.leakage_controls.unverified_rows_excluded).toBe(1);
    expect(result.leakage_controls.non_european_or_low_coverage_rows_excluded).toBe(1);
    expect(result.leakage_controls.invalid_or_unsettled_result_rows_excluded).toBe(1);
  });

  it("does not use a result that settled after a validation target kickoff as calibration evidence", () => {
    const input = rows();
    const lateSettlement = input.find(row => row.kickoff_at.startsWith("2026-01-01"))!;
    lateSettlement.settled_at = "2026-01-08T23:00:00.000Z";
    const result = runChronologicalCouponSelectionBacktest(input);
    expect(result.status).toBe("COMPLETE");
    expect(result.partitions.validation?.settled_training_rows_available_at_target).toBeLessThan(60);
    expect(result.partitions.validation?.future_training_settlements_excluded).toBeGreaterThan(0);
  });

  it("returns an explicit insufficient-data status rather than inventing a holdout", () => {
    const result = runChronologicalCouponSelectionBacktest(rows().slice(0, 30));
    expect(result.status).toBe("INSUFFICIENT_CHRONOLOGICAL_DATES");
    expect(result.partitions.untouched_holdout).toBeNull();
  });
});
