import { describe, expect, it } from "vitest";
import {
  buildMarketOddsFairSnapshot,
  buildMarketOddsShadowReport,
  buildMarketConsensusSettlementReport,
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


describe("durable pre-match no-vig market snapshots", () => {
  it("creates a synchronized median fair-probability snapshot from two books", () => {
    const quotes = [
      quote("Bwin", "1X2", "1", 2.00),
      quote("Bwin", "1X2", "X", 3.30),
      quote("Bwin", "1X2", "2", 4.00),
      quote("Unibet", "1X2", "1", 2.10),
      quote("Unibet", "1X2", "X", 3.20),
      quote("Unibet", "1X2", "2", 3.80),
    ];
    const snapshot = buildMarketOddsFairSnapshot(quotes, "match-1", "1X2", "1", now);
    expect(snapshot).not.toBeNull();
    expect(snapshot).toMatchObject({
      method: "NO_VIG_BOOKMAKER_MEDIAN_V1",
      match_id: "match-1",
      market: "1X2",
      selection: "1",
      bookmaker_count: 2,
      snapshot_at: "2026-12-20T17:55:00.000Z",
    });
    expect(snapshot!.fair_probability_percent).toBeGreaterThan(45);
    expect(snapshot!.fair_probability_percent).toBeLessThan(50);
  });

  it("derives Double Chance from the same complete 1X2 vectors", () => {
    const quotes = [
      quote("Bwin", "1X2", "1", 2.00),
      quote("Bwin", "1X2", "X", 3.30),
      quote("Bwin", "1X2", "2", 4.00),
      quote("Unibet", "1X2", "1", 2.10),
      quote("Unibet", "1X2", "X", 3.20),
      quote("Unibet", "1X2", "2", 3.80),
    ];
    const snapshot = buildMarketOddsFairSnapshot(quotes, "match-1", "DOUBLE_CHANCE", "1X", now);
    expect(snapshot?.bookmaker_count).toBe(2);
    expect(snapshot!.fair_probability_percent).toBeGreaterThan(70);
  });

  it("does not save a single-bookmaker or time-misaligned snapshot", () => {
    const singleBook = [
      quote("Bwin", "1X2", "1", 2.00),
      quote("Bwin", "1X2", "X", 3.30),
      quote("Bwin", "1X2", "2", 4.00),
    ];
    expect(buildMarketOddsFairSnapshot(singleBook, "match-1", "1X2", "1", now)).toBeNull();

    const misaligned = [
      quote("Bwin", "1X2", "1", 2.00),
      quote("Bwin", "1X2", "X", 3.30),
      quote("Bwin", "1X2", "2", 4.00),
      quote("Unibet", "1X2", "1", 2.10, {
        captured_at: "2026-12-20T17:30:00.000Z",
        provider_polled_at: "2026-12-20T17:29:00.000Z",
        price_timestamp: "2026-12-20T17:28:00.000Z",
      }),
      quote("Unibet", "1X2", "X", 3.20, {
        captured_at: "2026-12-20T17:30:00.000Z",
        provider_polled_at: "2026-12-20T17:29:00.000Z",
        price_timestamp: "2026-12-20T17:28:00.000Z",
      }),
      quote("Unibet", "1X2", "2", 3.80, {
        captured_at: "2026-12-20T17:30:00.000Z",
        provider_polled_at: "2026-12-20T17:29:00.000Z",
        price_timestamp: "2026-12-20T17:28:00.000Z",
      }),
    ];
    expect(buildMarketOddsFairSnapshot(misaligned, "match-1", "1X2", "1", now)).toBeNull();
  });
});

describe("prospective market-consensus settlement comparison", () => {
  function settledRow(index: number, overrides: Record<string, unknown> = {}) {
    const kickoff = new Date(Date.parse("2026-01-01T12:00:00.000Z") + index * 86_400_000);
    const kickoffAt = kickoff.toISOString();
    const snapshot = {
      method: "NO_VIG_BOOKMAKER_MEDIAN_V1",
      match_id: "fixture-" + index,
      market: "1X2",
      selection: "1",
      fair_probability_percent: 72,
      bookmaker_count: 2,
      snapshot_at: new Date(kickoff.getTime() - 10 * 60_000).toISOString(),
      snapshot_spread_ms: 60_000,
      kickoff_at: kickoffAt,
      bookmakers: [
        { name: "Bwin", provider: "api-football", fair_probability_percent: 71, captured_at: new Date(kickoff.getTime() - 10 * 60_000).toISOString() },
        { name: "Unibet", provider: "api-football", fair_probability_percent: 73, captured_at: new Date(kickoff.getTime() - 9 * 60_000).toISOString() },
      ],
    };
    return {
      match_id: "fixture-" + index,
      market: "1X2",
      selection: "1",
      probability: 70,
      verdict: "WYBRANY",
      settlement_status: index % 3 === 0 ? "won" : "lost",
      verified: 1,
      created_at: new Date(kickoff.getTime() - 20 * 60_000).toISOString(),
      data_coverage: { market_consensus_snapshot: snapshot },
      ...overrides,
    };
  }

  it("splits by kickoff chronology and requires 30 fixtures in both validation and holdout", () => {
    const rows = Array.from({ length: 150 }, (_, index) => settledRow(index));
    const report = buildMarketConsensusSettlementReport(rows);
    expect(report.status).toBe("reviewable");
    expect(report.fixtures).toBe(150);
    expect(report.development.fixtures).toBe(90);
    expect(report.validation.fixtures).toBe(30);
    expect(report.holdout.fixtures).toBe(30);
    expect(report.live_promotion_allowed).toBe(false);
  });

  it("uses only one best-probability candidate per fixture and rejects post-kickoff snapshots", () => {
    const first = settledRow(0);
    const duplicate = settledRow(0, { probability: 78 });
    const late = settledRow(1, {
      data_coverage: {
        market_consensus_snapshot: {
          ...((settledRow(1).data_coverage as Record<string, unknown>).market_consensus_snapshot as object),
          snapshot_at: "2026-01-02T13:00:00.000Z",
        },
      },
    });
    const report = buildMarketConsensusSettlementReport([first, duplicate, late]);
    expect(report.fixtures).toBe(1);
    expect(report.development.moneyball.sample).toBe(1);
  });

  it("ignores unverified, pending, rejected and malformed legacy snapshots", () => {
    const rows = [
      settledRow(0, { verified: 0 }),
      settledRow(1, { settlement_status: "pending" }),
      settledRow(2, { verdict: "ODRZUCONY" }),
      settledRow(3, { data_coverage: "{broken" }),
    ];
    const report = buildMarketConsensusSettlementReport(rows);
    expect(report.fixtures).toBe(0);
    expect(report.status).toBe("insufficient_sample");
  });
});
