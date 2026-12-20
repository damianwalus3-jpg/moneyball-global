import { describe, expect, it } from "vitest";
import {
  buildMarketOddsShadowReport,
  type MarketConsensusPrediction,
  type MarketConsensusQuote,
} from "./provider-market-consensus";

const now = Date.parse("2026-12-20T18:00:00.000Z");
const base = {
  match_id: "match-1",
  provider: "api-football",
  phase: "prematch",
  suspended: 0,
  captured_at: "2026-12-20T17:55:00.000Z",
  provider_polled_at: "2026-12-20T17:54:00.000Z",
  price_timestamp: "2026-12-20T17:53:00.000Z",
};
function quote(
  bookmaker: string,
  market: string,
  selection: string,
  odds: number,
  overrides: Partial<MarketConsensusQuote> = {},
): MarketConsensusQuote {
  return { ...base, bookmaker, mapped_market: market, mapped_selection: selection, odds, ...overrides };
}
function prediction(
  market: string,
  selection: string,
  probability: number,
  overrides: Partial<MarketConsensusPrediction> = {},
): MarketConsensusPrediction {
  return {
    match_id: "match-1",
    market,
    selection,
    probability,
    verdict: "WYBRANY",
    settlement_status: "pending",
    created_at: "2026-12-20T17:30:00.000Z",
    ...overrides,
  };
}

describe("read-only no-vig provider market consensus", () => {
  it("de-vigs complete 1X2 books, derives Double Chance, and compares Moneyball picks", () => {
    const quotes = [
      quote("Bwin", "1X2", "1", 2.00),
      quote("Bwin", "1X2", "X", 3.30),
      quote("Bwin", "1X2", "2", 4.00),
      quote("Unibet", "1X2", "1", 2.10),
      quote("Unibet", "1X2", "X", 3.20),
      quote("Unibet", "1X2", "2", 3.80),
    ];
    const predictions = [
      prediction("1X2", "1", 70),
      prediction("DOUBLE_CHANCE", "1X", 82),
    ];

    const report = buildMarketOddsShadowReport(quotes, predictions, now);
    expect(report.status).toBe("ready");
    expect(report.quote_rows_considered).toBe(6);
    expect(report.complete_bookmaker_markets).toBe(2);
    expect(report.predictions_reviewed).toBe(2);
    expect(report.predictions_with_consensus).toBe(2);

    const home = report.groups.find((row) => row.market === "1X2" && row.selection === "1");
    const doubleChance = report.groups.find((row) => row.market === "DOUBLE_CHANCE" && row.selection === "1X");
    expect(home?.sample).toBe(1);
    expect(home?.bookmakers).toBe(2);
    expect(home?.mean_market_probability_percent).toBeGreaterThan(45);
    expect(home?.mean_market_probability_percent).toBeLessThan(50);
    expect(doubleChance?.mean_market_probability_percent).toBeGreaterThan(home?.mean_market_probability_percent ?? 0);
  });

  it("de-vigs paired goal markets separately and keeps each line isolated", () => {
    const quotes = [
      quote("Bwin", "GOALS", "OVER_2.5", 1.80),
      quote("Bwin", "GOALS", "UNDER_2.5", 2.05),
      quote("Unibet", "GOALS", "OVER_2.5", 1.90),
      quote("Unibet", "GOALS", "UNDER_2.5", 1.95),
      quote("Bwin", "GOALS", "BTTS_YES", 1.75),
      quote("Bwin", "GOALS", "BTTS_NO", 2.10),
      quote("Unibet", "GOALS", "BTTS_YES", 1.80),
      quote("Unibet", "GOALS", "BTTS_NO", 2.00),
    ];
    const report = buildMarketOddsShadowReport(
      quotes,
      [prediction("GOALS", "OVER_2.5", 66), prediction("GOALS", "BTTS_YES", 68)],
      now,
    );
    expect(report.status).toBe("ready");
    expect(report.complete_bookmaker_markets).toBe(4);
    expect(report.predictions_with_consensus).toBe(2);
    expect(report.groups.map((row) => row.selection).sort()).toEqual(["BTTS_YES", "OVER_2.5"]);
  });

  it("does not call a single bookmaker or incomplete market a consensus", () => {
    const quotes = [
      quote("Bwin", "1X2", "1", 2.0),
      quote("Bwin", "1X2", "X", 3.2),
      quote("Bwin", "1X2", "2", 4.1),
      quote("Unibet", "1X2", "1", 2.1),
      quote("Unibet", "1X2", "X", 3.1),
    ];
    const report = buildMarketOddsShadowReport(quotes, [prediction("1X2", "1", 75)], now);
    expect(report.status).toBe("insufficient_bookmakers");
    expect(report.predictions_reviewed).toBe(1);
    expect(report.predictions_with_consensus).toBe(0);
    expect(report.predictions_without_consensus).toBe(1);
    expect(report.groups).toEqual([]);
  });

  it("rejects stale, post-kickoff, suspended and fair-odds-only rows", () => {
    const quotes = [
      quote("Bwin", "1X2", "1", 2.0, {
        captured_at: "2026-12-20T10:00:00.000Z",
        provider_polled_at: "2026-12-20T10:00:00.000Z",
        price_timestamp: "2026-12-20T10:00:00.000Z",
      }),
      quote("Bwin", "1X2", "X", 3.2, { suspended: 1 }),
      quote("Bwin", "1X2", "2", 4.0, { provider: "fair-market-feed" }),
    ];
    const report = buildMarketOddsShadowReport(quotes, [prediction("1X2", "1", 80)], now);
    expect(report.status).toBe("insufficient_quotes");
    expect(report.quote_rows_considered).toBe(0);
    expect(report.predictions_without_consensus).toBe(1);
  });

  it("rejects mixed bookmaker snapshots when outcome timestamps are too far apart", () => {
    const quotes = [
      quote("Bwin", "1X2", "1", 2.0),
      quote("Bwin", "1X2", "X", 3.2, {
        captured_at: "2026-12-20T17:20:00.000Z",
        provider_polled_at: "2026-12-20T17:19:00.000Z",
        price_timestamp: "2026-12-20T17:18:00.000Z",
      }),
      quote("Bwin", "1X2", "2", 4.0),
      quote("Unibet", "1X2", "1", 2.1),
      quote("Unibet", "1X2", "X", 3.1),
      quote("Unibet", "1X2", "2", 3.8),
    ];
    const report = buildMarketOddsShadowReport(quotes, [prediction("1X2", "1", 70)], now);
    expect(report.status).toBe("insufficient_bookmakers");
    expect(report.complete_bookmaker_markets).toBe(1);
  });

  it("deduplicates predictions and excludes rejected, settled, invalid and low-probability rows", () => {
    const quotes = [
      quote("Bwin", "1X2", "1", 2.0),
      quote("Bwin", "1X2", "X", 3.2),
      quote("Bwin", "1X2", "2", 4.0),
      quote("Unibet", "1X2", "1", 2.1),
      quote("Unibet", "1X2", "X", 3.1),
      quote("Unibet", "1X2", "2", 3.8),
    ];
    const report = buildMarketOddsShadowReport(quotes, [
      prediction("1X2", "1", 68, { created_at: "2026-12-20T17:00:00.000Z" }),
      prediction("1X2", "1", 72, { created_at: "2026-12-20T17:40:00.000Z" }),
      prediction("1X2", "X", 63),
      prediction("1X2", "2", 70, { verdict: "ODRZUCONY" }),
      prediction("1X2", "1", 78, { settlement_status: "won" }),
    ], now);
    expect(report.predictions_reviewed).toBe(1);
    expect(report.predictions_with_consensus).toBe(1);
    expect(report.groups[0]?.mean_model_probability_percent).toBe(72);
  });
});
