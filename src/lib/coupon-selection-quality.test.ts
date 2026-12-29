import { describe, expect, it } from "vitest";
import { buildNoVigCouponMarketBenchmarks } from "./coupon-market-comparison";
import { calculateConservativeCouponRanking, compareConservativeCouponRankings } from "./coupon-candidate-ranking";

const now = Date.parse("2026-12-28T12:00:00.000Z");
function prediction(match: string, market: string, selection: string, bookmaker: string, odds: number) {
  const timestamp = "2026-12-28T11:58:00.000Z";
  return {
    match_id: match,
    market,
    selection,
    data_coverage: {
      decision_quote_status: "FRESH_CONFIRMED",
      decision_quote_id: match + "-" + bookmaker + "-" + selection,
      decision_quote_odds: odds,
      decision_quote_source: "API-Football",
      decision_quote_bookmaker: bookmaker,
      decision_quote_phase: "prematch",
      decision_quote_suspended: false,
      decision_quote_market: market,
      decision_quote_selection: selection,
      decision_quote_captured_at: timestamp,
      decision_quote_provider_polled_at: timestamp,
      decision_quote_price_timestamp: timestamp,
      decision_quote_options: [{
        id: match + "-" + bookmaker + "-" + selection,
        odds,
        provider: "API-Football",
        bookmaker,
        phase: "prematch",
        suspended: false,
        mapped_market: market,
        mapped_selection: selection,
        captured_at: timestamp,
        provider_polled_at: timestamp,
        price_timestamp: timestamp,
      }],
    },
  };
}

describe("no-vig same-bookmaker market benchmarks", () => {
  it("de-margins complete 1X2 outcome sets per bookmaker and takes the median fair probability", () => {
    const rows = [
      prediction("m1", "1X2", "1", "Bwin Belgium", 2),
      prediction("m1", "1X2", "X", "Bwin Belgium", 3.5),
      prediction("m1", "1X2", "2", "Bwin Belgium", 4),
      prediction("m1", "1X2", "1", "Unibet Belgium", 2.05),
      prediction("m1", "1X2", "X", "Unibet Belgium", 3.45),
      prediction("m1", "1X2", "2", "Unibet Belgium", 3.9),
    ];
    const result = buildNoVigCouponMarketBenchmarks(rows, now);
    const home = result.get("m1|1X2|1");
    expect(home?.bookmaker_snapshots).toBe(2);
    expect(home?.fair_probability_percent).toBeCloseTo(
      ((1 / 2) / ((1 / 2) + (1 / 3.5) + (1 / 4)) * 100 +
        (1 / 2.05) / ((1 / 2.05) + (1 / 3.45) + (1 / 3.9)) * 100) / 2,
      6,
    );
  });

  it("does not construct a market probability from incomplete, mixed-book or overlapping DC outcomes", () => {
    const incomplete = [
      prediction("m2", "1X2", "1", "Bwin Belgium", 2),
      prediction("m2", "1X2", "X", "Bwin Belgium", 3.5),
    ];
    const mixed = [
      prediction("m3", "GOALS", "BTTS_YES", "Bwin Belgium", 1.8),
      prediction("m3", "GOALS", "BTTS_NO", "Unibet Belgium", 2.1),
    ];
    const dc = [
      prediction("m4", "DOUBLE_CHANCE", "1X", "Bwin Belgium", 1.3),
      prediction("m4", "DOUBLE_CHANCE", "X2", "Bwin Belgium", 1.6),
      prediction("m4", "DOUBLE_CHANCE", "12", "Bwin Belgium", 1.5),
    ];
    const result = buildNoVigCouponMarketBenchmarks([...incomplete, ...mixed, ...dc], now);
    expect(result.size).toBe(0);
  });

  it("supports BTTS and matching over/under goal lines", () => {
    const rows = [
      prediction("m5", "GOALS", "BTTS_YES", "Bwin Belgium", 1.8),
      prediction("m5", "GOALS", "BTTS_NO", "Bwin Belgium", 2.0),
      prediction("m6", "GOALS", "OVER_2.5", "Bwin Belgium", 1.9),
      prediction("m6", "GOALS", "UNDER_2.5", "Bwin Belgium", 1.95),
    ];
    const result = buildNoVigCouponMarketBenchmarks(rows, now);
    expect(result.get("m5|GOALS|BTTS_YES")?.fair_probability_percent).toBeGreaterThan(50);
    expect(result.get("m5|GOALS|BTTS_YES")?.bookmaker_snapshots).toBe(1);
    expect(result.get("m6|GOALS|OVER_2.5")?.fair_probability_percent).toBeGreaterThan(50);
    expect(result.get("m6|GOALS|OVER_2.5")?.bookmaker_snapshots).toBe(1);
  });

  it("excludes market quotes captured after the chronological forecast cutoff", () => {
    const rows = [
      prediction("m8", "1X2", "1", "Bwin Belgium", 2),
      prediction("m8", "1X2", "X", "Bwin Belgium", 3.5),
      prediction("m8", "1X2", "2", "Bwin Belgium", 4),
    ].map(row => ({ ...row, as_of: "2026-12-28T11:57:00.000Z" }));
    expect(buildNoVigCouponMarketBenchmarks(rows, now).size).toBe(0);
    const availableAtForecast = rows.map(row => ({ ...row, as_of: "2026-12-28T11:59:00.000Z" }));
    expect(buildNoVigCouponMarketBenchmarks(availableAtForecast, now).size).toBe(3);
  });

  it("ignores snapshots whose outcome prices were polled more than five minutes apart", () => {
    const first = prediction("m7", "GOALS", "BTTS_YES", "Bwin Belgium", 1.8);
    const second = prediction("m7", "GOALS", "BTTS_NO", "Bwin Belgium", 2.0);
    const coverage = second.data_coverage;
    coverage.decision_quote_provider_polled_at = "2026-12-28T11:50:00.000Z";
    coverage.decision_quote_options[0]!.provider_polled_at = "2026-12-28T11:50:00.000Z";
    const result = buildNoVigCouponMarketBenchmarks([first, second], now);
    expect(result.size).toBe(0);
  });
});

describe("conservative EV coupon ranking", () => {
  it("ranks by risk-adjusted EV and applies a capped market-disagreement haircut only with two books", () => {
    const ranking = calculateConservativeCouponRanking({
      modelProbabilityPercent: 88,
      odds: 1.35,
      marketBenchmark: {
        match_id: "m1",
        market: "1X2",
        selection: "1",
        fair_probability_percent: 74,
        bookmaker_snapshots: 3,
        bookmaker_names: ["Bwin", "Unibet", "Ladbrokes"],
      },
    });
    expect(ranking.market_edge_percentage_points).toBe(14);
    expect(ranking.disagreement_haircut_percentage_points).toBe(3);
    expect(ranking.conservative_probability_percent).toBe(85);
    expect(ranking.conservative_ev_percent).toBeCloseTo(14.75, 8);
  });

  it("ranks GLOBAL candidates by EV from the exact fresh quote when no historic market benchmark exists", () => {
    const strongerEv = calculateConservativeCouponRanking({
      modelProbabilityPercent: 72,
      odds: 2,
      marketBenchmark: null,
    });
    const higherProbability = calculateConservativeCouponRanking({
      modelProbabilityPercent: 82,
      odds: 1.5,
      marketBenchmark: null,
    });

    expect(strongerEv.market_fair_probability_percent).toBeNull();
    expect(strongerEv.market_bookmaker_snapshots).toBe(0);
    expect(strongerEv.disagreement_haircut_percentage_points).toBe(0);
    expect(strongerEv.conservative_ev_percent).toBeCloseTo(44, 8);
    expect(higherProbability.conservative_ev_percent).toBeCloseTo(23, 8);
    expect(compareConservativeCouponRankings(
      { ...strongerEv, probability: 72 },
      { ...higherProbability, probability: 82 },
    )).toBeLessThan(0);
  });

  it("does not invent a market price or penalize a single-book snapshot", () => {
    const ranking = calculateConservativeCouponRanking({
      modelProbabilityPercent: 75,
      odds: 1.55,
      marketBenchmark: {
        match_id: "m1",
        market: "1X2",
        selection: "1",
        fair_probability_percent: 68,
        bookmaker_snapshots: 1,
        bookmaker_names: ["Bwin"],
      },
    });
    expect(ranking.market_fair_probability_percent).toBe(68);
    expect(ranking.disagreement_haircut_percentage_points).toBe(0);
    expect(ranking.conservative_ev_percent).toBeCloseTo(16.25, 8);
  });
});
