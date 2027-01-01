import { describe, expect, it } from "vitest";
import type { ModelMarketPick } from "./d1-prediction-engine";
import {
  applyGlobalG3MarketBlend,
  GLOBAL_G3_PRODUCTION_MARKET_WEIGHT,
} from "./d1-global-market-blend";
import {
  buildMarketConsensusSnapshots,
  buildMarketConsensusSnapshotsIfComplete,
  type MarketConsensusQuote,
} from "./provider-market-consensus";

const now = Date.parse("2027-01-01T10:00:00.000Z");
const kickoff = "2027-01-01T12:00:00.000Z";

function quote(
  bookmaker: string,
  selection: string,
  odds: number,
  overrides: Partial<MarketConsensusQuote> = {},
): MarketConsensusQuote {
  return {
    match_id: "fixture-1",
    provider: "api-football",
    bookmaker,
    odds,
    suspended: 0,
    phase: "prematch",
    mapped_market: "1X2",
    mapped_selection: selection,
    captured_at: "2027-01-01T09:55:00.000Z",
    provider_polled_at: "2027-01-01T09:54:00.000Z",
    price_timestamp: "2027-01-01T09:53:00.000Z",
    ...overrides,
  };
}

function picks(): ModelMarketPick[] {
  return [
    { market: "1X2", selection: "1", probability: 55, expected_home_goals: 1.6, expected_away_goals: 0.9, expected_total_goals: 2.5, model_method: "POISSON_VERIFIED_RESULTS" },
    { market: "1X2", selection: "X", probability: 25, expected_home_goals: 1.6, expected_away_goals: 0.9, expected_total_goals: 2.5, model_method: "POISSON_VERIFIED_RESULTS" },
    { market: "1X2", selection: "2", probability: 20, expected_home_goals: 1.6, expected_away_goals: 0.9, expected_total_goals: 2.5, model_method: "POISSON_VERIFIED_RESULTS" },
    { market: "DOUBLE_CHANCE", selection: "1X", probability: 80, expected_home_goals: 1.6, expected_away_goals: 0.9, expected_total_goals: 2.5, model_method: "POISSON_VERIFIED_RESULTS" },
    { market: "DOUBLE_CHANCE", selection: "X2", probability: 45, expected_home_goals: 1.6, expected_away_goals: 0.9, expected_total_goals: 2.5, model_method: "POISSON_VERIFIED_RESULTS" },
    { market: "DOUBLE_CHANCE", selection: "12", probability: 75, expected_home_goals: 1.6, expected_away_goals: 0.9, expected_total_goals: 2.5, model_method: "POISSON_VERIFIED_RESULTS" },
    { market: "GOALS", selection: "OVER_2.5", probability: 53, expected_home_goals: 1.6, expected_away_goals: 0.9, expected_total_goals: 2.5, model_method: "POISSON_VERIFIED_RESULTS" },
  ];
}

const completeQuotes = [
  quote("Bwin", "1", 2.00),
  quote("Bwin", "X", 3.30),
  quote("Bwin", "2", 4.00),
  quote("Unibet", "1", 2.10),
  quote("Unibet", "X", 3.20),
  quote("Unibet", "2", 3.80),
];

describe("GLOBAL G3 production 1X2 market blend", () => {
  it("uses the fixed development-approved 80% weight and derives Double Chance from the blended vector", () => {
    const snapshots = buildMarketConsensusSnapshots(completeQuotes, now);
    const result = applyGlobalG3MarketBlend(picks(), snapshots, "fixture-1", kickoff, now);

    expect(GLOBAL_G3_PRODUCTION_MARKET_WEIGHT).toBe(0.8);
    expect(result.evidence.status).toBe("APPLIED");
    expect(result.evidence.weight).toBe(0.8);
    expect(result.evidence.bookmaker_count).toBe(2);
    expect(result.evidence.bookmaker_keys).toEqual(["bwin", "unibet"]);

    const market = result.evidence.market_probabilities!;
    const baseline = result.evidence.baseline_probabilities!;
    const blended = result.evidence.blended_probabilities!;
    expect(blended["1"]).toBeCloseTo(baseline["1"] * 0.2 + market["1"] * 0.8, 8);
    expect(blended.X).toBeCloseTo(baseline.X * 0.2 + market.X * 0.8, 8);
    expect(blended["2"]).toBeCloseTo(baseline["2"] * 0.2 + market["2"] * 0.8, 8);
    expect(blended["1"] + blended.X + blended["2"]).toBeCloseTo(100, 8);

    expect(result.picks.find(pick => pick.market === "1X2" && pick.selection === "1")?.probability)
      .toBeCloseTo(blended["1"], 8);
    expect(result.picks.find(pick => pick.market === "DOUBLE_CHANCE" && pick.selection === "1X")?.probability)
      .toBeCloseTo(blended["1"] + blended.X, 8);
    expect(result.picks.find(pick => pick.market === "DOUBLE_CHANCE" && pick.selection === "X2")?.probability)
      .toBeCloseTo(blended.X + blended["2"], 8);
    expect(result.picks.find(pick => pick.market === "DOUBLE_CHANCE" && pick.selection === "12")?.probability)
      .toBeCloseTo(blended["1"] + blended["2"], 8);
    expect(result.picks.find(pick => pick.market === "GOALS" && pick.selection === "OVER_2.5")?.probability)
      .toBe(53);
  });

  it("fails closed when odds pagination is incomplete", () => {
    const snapshots = buildMarketConsensusSnapshotsIfComplete(completeQuotes, false, now);
    const result = applyGlobalG3MarketBlend(picks(), snapshots, "fixture-1", kickoff, now);
    expect(snapshots).toEqual([]);
    expect(result.evidence.status).toBe("NOT_APPLIED");
    expect(result.evidence.reason).toBe("INCOMPLETE_OR_DUPLICATE_1X2_SNAPSHOTS");
    expect(result.picks).toEqual(picks());
  });

  it("fails closed for one bookmaker, a mismatched bookmaker set or missing outcome", () => {
    const oneBook = completeQuotes.filter(row => row.bookmaker === "Bwin");
    expect(applyGlobalG3MarketBlend(picks(), buildMarketConsensusSnapshots(oneBook, now), "fixture-1", kickoff, now)
      .evidence.reason).toBe("INCOMPLETE_OR_DUPLICATE_1X2_SNAPSHOTS");

    const mismatchedBookSet = buildMarketConsensusSnapshots(completeQuotes, now).map(snapshot =>
      snapshot.market === "1X2" && snapshot.selection === "X"
        ? { ...snapshot, bookmaker_keys: ["bwin", "ladbrokes"] }
        : snapshot
    );
    expect(applyGlobalG3MarketBlend(picks(), mismatchedBookSet, "fixture-1", kickoff, now)
      .evidence.reason).toBe("BOOKMAKER_SET_MISMATCH");

    const missingOutcome = completeQuotes.filter(row => row.mapped_selection !== "2");
    expect(applyGlobalG3MarketBlend(picks(), buildMarketConsensusSnapshots(missingOutcome, now), "fixture-1", kickoff, now)
      .evidence.reason).toBe("INCOMPLETE_OR_DUPLICATE_1X2_SNAPSHOTS");
  });

  it("fails closed when any snapshot is stale, post-kickoff or unsynchronized", () => {
    const stale = completeQuotes.map(row => ({
      ...row,
      captured_at: "2027-01-01T02:00:00.000Z",
      provider_polled_at: "2027-01-01T02:00:00.000Z",
      price_timestamp: "2027-01-01T02:00:00.000Z",
    }));
    expect(applyGlobalG3MarketBlend(picks(), buildMarketConsensusSnapshots(stale, now), "fixture-1", kickoff, now)
      .evidence.status).toBe("NOT_APPLIED");

    const afterKickoff = buildMarketConsensusSnapshots(completeQuotes, now).map(snapshot => ({
      ...snapshot,
      captured_at: "2027-01-01T12:01:00.000Z",
    }));
    expect(applyGlobalG3MarketBlend(picks(), afterKickoff, "fixture-1", kickoff, now)
      .evidence.reason).toBe("STALE_OR_UNSYNCHRONIZED_1X2_SNAPSHOTS");

    const unsynchronized = buildMarketConsensusSnapshots(completeQuotes, now).map((snapshot, index) => ({
      ...snapshot,
      captured_at: index === 2 ? "2027-01-01T09:30:00.000Z" : snapshot.captured_at,
    }));
    expect(applyGlobalG3MarketBlend(picks(), unsynchronized, "fixture-1", kickoff, now)
      .evidence.reason).toBe("STALE_OR_UNSYNCHRONIZED_1X2_SNAPSHOTS");
  });

  it("does not apply the market blend to a fixture without complete Poisson 1X2 probabilities", () => {
    const noAway = picks().filter(pick => !(pick.market === "1X2" && pick.selection === "2"));
    const result = applyGlobalG3MarketBlend(noAway, buildMarketConsensusSnapshots(completeQuotes, now), "fixture-1", kickoff, now);
    expect(result.evidence.status).toBe("NOT_APPLIED");
    expect(result.evidence.reason).toBe("INCOMPLETE_POISSON_1X2");
    expect(result.picks).toEqual(noAway);
  });

  it("does not apply after kickoff or with invalid timestamps", () => {
    const snapshots = buildMarketConsensusSnapshots(completeQuotes, now);
    expect(applyGlobalG3MarketBlend(picks(), snapshots, "fixture-1", kickoff, Date.parse(kickoff)).evidence.reason)
      .toBe("FIXTURE_NOT_PREMATCH");
    expect(applyGlobalG3MarketBlend(picks(), snapshots, "fixture-1", "invalid", now).evidence.reason)
      .toBe("FIXTURE_NOT_PREMATCH");
  });
});
