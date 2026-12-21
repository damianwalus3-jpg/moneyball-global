import { describe, expect, it } from "vitest";
import {
  buildChronologicalMarketConsensusReport,
  buildMarketSelectionCalibration,
  buildSettledMarketConsensusComparison,
  compareProviderForecasts,
  type ChronologicalMarketConsensusRow,
  type ProviderForecastInput,
  type SettledPredictionQualityRow,
} from "./prediction-quality";

describe("market-selection calibration", () => {
  it("uses only approved verified settled picks and deduplicates one match/selection", () => {
    const rows: SettledPredictionQualityRow[] = [
      { id: "1", match_id: "m1", market: "GOALS", selection: "OVER_2.5", probability: 80, verdict: "WYBRANY", settlement_status: "won", verified: 1, created_at: "2026-01-01T10:00:00Z" },
      { id: "2", match_id: "m1", market: "GOALS", selection: "OVER_2.5", probability: 90, verdict: "WYBRANY", settlement_status: "won", verified: 1, created_at: "2026-01-01T11:00:00Z" },
      { id: "3", match_id: "m2", market: "GOALS", selection: "OVER_2.5", probability: 70, verdict: "WYBRANY", settlement_status: "lost", verified: 1, created_at: "2026-01-02T10:00:00Z" },
      { id: "4", match_id: "m3", market: "GOALS", selection: "OVER_2.5", probability: 95, verdict: "ODRZUCONY", settlement_status: "won", verified: 1 },
      { id: "5", match_id: "m4", market: "GOALS", selection: "OVER_2.5", probability: 85, verdict: "WYBRANY", settlement_status: "won", verified: 0 },
      { id: "6", match_id: "m5", market: "GOALS", selection: "OVER_2.5", probability: 60, verdict: "WYBRANY", settlement_status: "won", verified: 1 },
      { id: "7", match_id: "m6", market: "GOALS", selection: "OVER_2.5", probability: "NaN", verdict: "WYBRANY", settlement_status: "won", verified: 1 },
    ];

    const report = buildMarketSelectionCalibration(rows);
    expect(report.sample).toBe(2);
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]).toMatchObject({
      market: "GOALS",
      selection: "OVER_2.5",
      sample: 2,
      wins: 1,
      losses: 1,
      hit_rate_percent: 50,
      mean_probability_percent: 80,
      sample_warning: true,
    });
    expect(report.groups[0]?.bins.map((bin) => bin.label)).toEqual(["70–75%", "90–95%"]);
    expect(report.groups[0]?.brier_score).toBeCloseTo(0.25, 4);
  });

  it("keeps selections and markets separated", () => {
    const rows: SettledPredictionQualityRow[] = [
      { id: "1", match_id: "m1", market: "1X2", selection: "1", probability: 70, verdict: "WYBRANY", settlement_status: "won", verified: true },
      { id: "2", match_id: "m2", market: "DOUBLE_CHANCE", selection: "1X", probability: 75, verdict: "WYBRANY", settlement_status: "lost", verified: true },
    ];
    expect(buildMarketSelectionCalibration(rows).groups.map((item) => item.market + ":" + item.selection))
      .toEqual(["1X2:1", "DOUBLE_CHANCE:1X"]);
  });
});

describe("same-fixture API-Football Pro comparison", () => {
  const row = (overrides: Partial<ProviderForecastInput> = {}): ProviderForecastInput => ({
    match_id: "m1",
    kickoff_at: "2026-12-01T18:00:00.000Z",
    captured_at: "2026-12-01T17:00:00.000Z",
    moneyball_captured_at: "2026-12-01T17:00:00.000Z",
    home_score: 2,
    away_score: 0,
    moneyball_home: 50,
    moneyball_draw: 30,
    moneyball_away: 20,
    provider_home: 60,
    provider_draw: 20,
    provider_away: 20,
    ...overrides,
  });

  it("compares both models on the same fixtures and reports a reviewable sample only after 30", () => {
    const rows = Array.from({ length: 30 }, (_, index) => row({ match_id: "m" + index }));
    const result = compareProviderForecasts(rows);
    expect(result).toMatchObject({ paired_fixtures: 30, status: "reviewable" });
    expect(result.moneyball?.accuracy_percent).toBe(100);
    expect(result.api_football?.accuracy_percent).toBe(100);
    expect(result.api_football_accuracy_delta_percentage_points).toBe(0);
  });

  it("rejects post-kickoff, incomplete and non-normalized forecasts", () => {
    const result = compareProviderForecasts([
      row({ match_id: "late", captured_at: "2026-12-01T18:00:00.000Z" }),
      row({ match_id: "moneyball-late", moneyball_captured_at: "2026-12-01T18:01:00.000Z" }),
      row({ match_id: "incomplete", provider_draw: null }),
      row({ match_id: "bad-sum", provider_home: 60, provider_draw: 20, provider_away: 10 }),
      row({ match_id: "bad-score", home_score: -1 }),
    ]);
    expect(result).toMatchObject({
      paired_fixtures: 0,
      status: "insufficient_sample",
      moneyball: null,
      api_football: null,
    });
  });

  it("does not count a tied top probability as a directional forecast", () => {
    const result = compareProviderForecasts([
      row({ moneyball_home: 40, moneyball_draw: 40, moneyball_away: 20 }),
    ]);
    expect(result.paired_fixtures).toBe(0);
  });
});


describe("settled no-vig market consensus comparison", () => {
  const row = (overrides: Partial<SettledPredictionQualityRow> = {}): SettledPredictionQualityRow => ({
    id: "p1",
    match_id: "m1",
    market: "1X2",
    selection: "1",
    probability: 80,
    verdict: "WYBRANY",
    settlement_status: "won",
    verified: 1,
    created_at: "2026-12-01T10:00:00.000Z",
    data_coverage: {
      market_consensus_snapshot: {
        market: "1X2",
        selection: "1",
        probability_percent: 60,
        bookmakers: 2,
        captured_at: "2026-12-01T09:59:00.000Z",
        kickoff_at: "2026-12-01T11:00:00.000Z",
        snapshot_spread_ms: 60_000,
        method: "PROPORTIONAL_NO_VIG_MEDIAN",
      },
    },
    ...overrides,
  });

  it("compares Moneyball and the stored pre-match market probability on settled picks", () => {
    const report = buildSettledMarketConsensusComparison([
      row(),
      row({
        id: "p2",
        match_id: "m2",
        probability: 70,
        settlement_status: "lost",
        data_coverage: {
          market_consensus_snapshot: {
            market: "1X2",
            selection: "1",
            probability_percent: 80,
            bookmakers: 3,
            captured_at: "2026-12-01T09:59:30.000Z",
            kickoff_at: "2026-12-01T11:00:00.000Z",
            snapshot_spread_ms: 60_000,
            method: "PROPORTIONAL_NO_VIG_MEDIAN",
          },
        },
      }),
    ]);
    expect(report.sample).toBe(2);
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]).toMatchObject({
      market: "1X2",
      selection: "1",
      sample: 2,
      wins: 1,
      hit_rate_percent: 50,
      mean_model_probability_percent: 75,
      mean_market_probability_percent: 70,
      model_brier_score: 0.265,
      market_brier_score: 0.4,
      model_brier_improvement_vs_market: 0.135,
      sample_warning: true,
    });
  });

  it("excludes unverified, pending, rejected, one-bookmaker and post-prediction snapshots", () => {
    const base = row();
    const withoutSnapshot = row({ id: "none", match_id: "none", data_coverage: {} });
    const oneBook = row({
      id: "one", match_id: "one",
      data_coverage: { market_consensus_snapshot: {
        market: "1X2", selection: "1",
        probability_percent: 60, bookmakers: 1, captured_at: "2026-12-01T09:59:00Z",
        kickoff_at: "2026-12-01T11:00:00Z", snapshot_spread_ms: 60_000,
        method: "PROPORTIONAL_NO_VIG_MEDIAN",
      } },
    });
    const afterPrediction = row({
      id: "late", match_id: "late",
      data_coverage: { market_consensus_snapshot: {
        market: "1X2", selection: "1",
        probability_percent: 60, bookmakers: 2, captured_at: "2026-12-01T10:01:00Z",
        kickoff_at: "2026-12-01T11:00:00Z", snapshot_spread_ms: 60_000,
        method: "PROPORTIONAL_NO_VIG_MEDIAN",
      } },
    });
    const result = buildSettledMarketConsensusComparison([
      base,
      withoutSnapshot,
      oneBook,
      afterPrediction,
      row({ id: "pending", match_id: "pending", settlement_status: "pending" }),
      row({ id: "rejected", match_id: "rejected", verdict: "ODRZUCONY" }),
      row({ id: "unverified", match_id: "unverified", verified: 0 }),
    ]);
    expect(result.sample).toBe(1);
    expect(result.groups[0]?.sample).toBe(1);
  });

  it("deduplicates the same match/market/selection to its latest prediction", () => {
    const report = buildSettledMarketConsensusComparison([
      row({ id: "old", created_at: "2026-12-01T09:00:00.000Z", probability: 90 }),
      row({ id: "new", created_at: "2026-12-01T10:00:00.000Z", probability: 70, settlement_status: "lost" }),
    ]);
    expect(report.sample).toBe(1);
    expect(report.groups[0]?.mean_model_probability_percent).toBe(70);
    expect(report.groups[0]?.wins).toBe(0);
  });
});


describe("chronological market-consensus forward validation", () => {
  function row(index: number, overrides: Record<string, unknown> = {}): ChronologicalMarketConsensusRow {
    const kickoff = new Date(Date.parse("2026-01-01T12:00:00.000Z") + index * 86_400_000);
    const kickoffAt = kickoff.toISOString();
    const snapshotAt = new Date(kickoff.getTime() - 30 * 60_000).toISOString();
    return {
      id: "p-" + index,
      match_id: "fixture-" + index,
      market: "1X2",
      selection: "1",
      probability: 70,
      verdict: "WYBRANY",
      settlement_status: index % 3 === 0 ? "won" : "lost",
      verified: 1,
      created_at: new Date(kickoff.getTime() - 20 * 60_000).toISOString(),
      kickoff_at: kickoffAt,
      data_coverage: {
        market_consensus_snapshot: {
          market: "1X2",
          selection: "1",
          probability_percent: 72,
          bookmakers: 2,
          captured_at: snapshotAt,
          snapshot_spread_ms: 60_000,
          method: "PROPORTIONAL_NO_VIG_MEDIAN",
        },
      },
      ...overrides,
    } as ChronologicalMarketConsensusRow;
  }

  it("uses a single top-probability pick per fixture and splits by kickoff chronology 60/20/20", () => {
    const rows = Array.from({ length: 150 }, (_, index) => row(index));
    const report = buildChronologicalMarketConsensusReport(rows);
    expect(report).toMatchObject({
      status: "reviewable",
      fixtures: 150,
      minimum_validation_holdout_fixtures: 30,
      live_promotion_allowed: false,
      development: { fixtures: 90 },
      validation: { fixtures: 30 },
      holdout: { fixtures: 30 },
    });
    expect(report.validation.moneyball.sample).toBe(30);
    expect(report.holdout.bookmaker_market.sample).toBe(30);
  });

  it("rejects late, unsynchronized and one-bookmaker snapshots", () => {
    const valid = row(0);
    const late = row(1, {
      data_coverage: {
        market_consensus_snapshot: {
          ...(row(1).data_coverage as Record<string, unknown>)["market_consensus_snapshot"] as object,
          captured_at: "2026-01-02T13:00:00.000Z",
        },
      },
    });
    const spread = row(2, {
      data_coverage: {
        market_consensus_snapshot: {
          ...(row(2).data_coverage as Record<string, unknown>)["market_consensus_snapshot"] as object,
          snapshot_spread_ms: 16 * 60_000,
        },
      },
    });
    const oneBook = row(3, {
      data_coverage: {
        market_consensus_snapshot: {
          ...(row(3).data_coverage as Record<string, unknown>)["market_consensus_snapshot"] as object,
          bookmakers: 1,
        },
      },
    });
    const afterKickoff = row(4, { created_at: "2026-01-05T13:00:00.000Z" });
    const report = buildChronologicalMarketConsensusReport(
      [valid, late, spread, oneBook, afterKickoff],
    );
    expect(report.fixtures).toBe(1);
    expect(report.holdout.moneyball.sample).toBe(1);
  });

  it("deduplicates multiple predictions for the same fixture to the highest model probability", () => {
    const lower = row(0, {
      id: "lower", probability: 68, market: "DOUBLE_CHANCE", selection: "1X",
      data_coverage: {
        market_consensus_snapshot: {
          market: "DOUBLE_CHANCE",
          selection: "1X",
          probability_percent: 82,
          bookmakers: 2,
          captured_at: "2026-01-01T11:30:00.000Z",
          snapshot_spread_ms: 60_000,
          kickoff_at: "2026-01-01T12:00:00.000Z",
          method: "PROPORTIONAL_NO_VIG_MEDIAN",
        },
      },
    });
    const higher = row(0, { id: "higher", probability: 79, market: "1X2", selection: "1" });
    const report = buildChronologicalMarketConsensusReport([lower, higher]);
    expect(report.fixtures).toBe(1);
    expect(report.holdout.moneyball.mean_probability_percent).toBe(79);
  });
});
