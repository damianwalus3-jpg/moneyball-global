import { describe, expect, it } from "vitest";
import {
  buildMarketOddsShadowReport,
  buildMarketConsensusSnapshots,
  buildMarketConsensusSnapshotsIfComplete,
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


describe("immutable no-vig market consensus snapshots", () => {
  it("returns pre-match snapshots only when at least two bookmakers provide complete synchronized vectors", () => {
    const quotes = [
      quote("Bwin", "1X2", "1", 2.00),
      quote("Bwin", "1X2", "X", 3.30),
      quote("Bwin", "1X2", "2", 4.00),
      quote("Unibet", "1X2", "1", 2.10),
      quote("Unibet", "1X2", "X", 3.20),
      quote("Unibet", "1X2", "2", 3.80),
    ];
    const snapshots = buildMarketConsensusSnapshots(quotes, now);
    const home = snapshots.find((item) => item.market === "1X2" && item.selection === "1");
    expect(home).toMatchObject({
      market: "1X2",
      selection: "1",
      bookmakers: 2,
      snapshot_spread_ms: 0,
      method: "PROPORTIONAL_NO_VIG_MEDIAN",
    });
    expect(home?.probability_percent).toBeGreaterThan(45);
    expect(home?.probability_percent).toBeLessThan(50);
    expect(Date.parse(home?.captured_at ?? "")).toBeLessThanOrEqual(now);
  });

  it("never creates final consensus snapshots while odds pagination is partial", () => {
    const quotes = [
      quote("Bwin", "1X2", "1", 2.00),
      quote("Bwin", "1X2", "X", 3.30),
      quote("Bwin", "1X2", "2", 4.00),
      quote("Unibet", "1X2", "1", 2.10),
      quote("Unibet", "1X2", "X", 3.20),
      quote("Unibet", "1X2", "2", 3.80),
    ];
    expect(buildMarketConsensusSnapshotsIfComplete(quotes, false, now)).toEqual([]);
    expect(buildMarketConsensusSnapshotsIfComplete(quotes, true, now).length).toBeGreaterThan(0);
  });

  it("does not produce a snapshot from one bookmaker or stale quotes", () => {
    const oneBook = [
      quote("Bwin", "1X2", "1", 2.0),
      quote("Bwin", "1X2", "X", 3.2),
      quote("Bwin", "1X2", "2", 4.0),
    ];
    expect(buildMarketConsensusSnapshots(oneBook, now)).toEqual([]);
    const stale = oneBook.map(item => ({
      ...item,
      captured_at: "2026-12-20T10:00:00.000Z",
      provider_polled_at: "2026-12-20T10:00:00.000Z",
      price_timestamp: "2026-12-20T10:00:00.000Z",
    }));
    expect(buildMarketConsensusSnapshots(stale, now)).toEqual([]);
  });

  it("rejects a median assembled from bookmaker snapshots more than 15 minutes apart", () => {
    const quotes = [
      quote("Bwin", "1X2", "1", 2.00),
      quote("Bwin", "1X2", "X", 3.30),
      quote("Bwin", "1X2", "2", 4.00),
      ...[
        ["1", 2.10], ["X", 3.20], ["2", 3.80],
      ].map(([selection, odds]) => quote("Unibet", "1X2", String(selection), Number(odds), {
        captured_at: "2026-12-20T17:30:00.000Z",
        provider_polled_at: "2026-12-20T17:29:00.000Z",
        price_timestamp: "2026-12-20T17:28:00.000Z",
      })),
    ];
    expect(buildMarketConsensusSnapshots(quotes, now)).toEqual([]);
  });

  it("derives Double Chance snapshots from the de-vigged 1X2 vector and keeps goal lines separate", () => {
    const quotes = [
      ...[
        ["Bwin", 2.0, 3.3, 4.0],
        ["Unibet", 2.1, 3.2, 3.8],
      ].flatMap(([book, home, draw, away]) => [
        quote(String(book), "1X2", "1", Number(home)),
        quote(String(book), "1X2", "X", Number(draw)),
        quote(String(book), "1X2", "2", Number(away)),
      ]),
      quote("Bwin", "GOALS", "OVER_2.5", 1.8),
      quote("Bwin", "GOALS", "UNDER_2.5", 2.05),
      quote("Unibet", "GOALS", "OVER_2.5", 1.9),
      quote("Unibet", "GOALS", "UNDER_2.5", 1.95),
    ];
    const snapshots = buildMarketConsensusSnapshots(quotes, now);
    expect(snapshots.some(item => item.market === "DOUBLE_CHANCE" && item.selection === "1X")).toBe(true);
    expect(snapshots.some(item => item.market === "GOALS" && item.selection === "OVER_2.5")).toBe(true);
  });
});
