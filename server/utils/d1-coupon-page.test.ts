import { describe, expect, it } from "vitest";
import {
  attachD1CouponLedgerAggregates,
  buildD1CouponPageData,
  normalizeD1CouponLeg,
  normalizeD1Prediction,
} from "../../server/utils/d1-coupon-page";

const match = {
  id: "match-1",
  owner_id: "owner-1",
  scan_run_id: null,
  external_id: "fixture-1",
  source: "manual",
  competition: "Premier League",
  country: "England",
  gender: "men",
  home_team: "Arsenal",
  away_team: "Chelsea",
  kickoff_at: "2026-12-16T18:00:00.000Z",
  kickoff_date: "2026-12-16",
  status: "scheduled",
  created_at: "2026-12-15T12:00:00.000Z",
  updated_at: "2026-12-15T12:00:00.000Z",
};

const prediction = {
  id: "prediction-1",
  owner_id: "owner-1",
  match_id: "match-1",
  model_version: "moneyball-v1",
  market: "1X2",
  selection: "1",
  probability: 82,
  confidence: "HIGH",
  verdict: "WYBRANY",
  rationale: "Model evidence verified.",
  created_at: "2026-12-16T08:00:00.000Z",
  group_name: "MAIN",
  odds: 2.5,
  settlement_status: "pending",
  verified: 1,
  note: null,
  data_source: "STRIKERAPI_ODDS",
  data_coverage: JSON.stringify({ books: 3, model_coverage: 72 }),
  scan_run_id: null,
  stake: null,
  potential_return: null,
  profit_loss: null,
  decision_status: "FINAL",
  source_class: "MODEL",
};

describe("D1 coupon-page assembly", () => {
  it("attaches signed, per-coupon stake and return ledger aggregates without cross-coupon leakage", () => {
    const coupons = attachD1CouponLedgerAggregates([
      { id: "coupon-win", stake: 5 },
      { id: "coupon-loss", stake: 5 },
    ], [
      {
        coupon_id: "coupon-win",
        recorded_return: 12.5,
        return_transaction_count: 1,
        recorded_stake: 5,
        stake_transaction_count: 1,
      },
      {
        coupon_id: "coupon-loss",
        recorded_return: -5,
        return_transaction_count: 1,
        recorded_stake: 5,
        stake_transaction_count: 1,
      },
    ]);
    expect(coupons[0]).toMatchObject({
      id: "coupon-win",
      recorded_return: 12.5,
      return_transaction_count: 1,
      recorded_stake: 5,
      stake_transaction_count: 1,
    });
    expect(coupons[1]).toMatchObject({
      id: "coupon-loss",
      recorded_return: -5,
      return_transaction_count: 1,
      recorded_stake: 5,
      stake_transaction_count: 1,
    });
    expect(attachD1CouponLedgerAggregates([{ id: "coupon-empty" }], [])[0])
      .toMatchObject({
        recorded_return: 0,
        return_transaction_count: 0,
        recorded_stake: 0,
        stake_transaction_count: 0,
      });
  });

  it("merges linked picks and today's predictions, enriches legs and filters unsupported matches", () => {
    const excludedMatch = {
      ...match,
      id: "match-women",
      competition: "La Liga",
      country: "Spain",
      gender: "women",
      home_team: "Barcelona",
      away_team: "Real Madrid",
    };
    const excludedPrediction = { ...prediction, id: "prediction-women", match_id: "match-women" };
    const page = buildD1CouponPageData({
      todayMatches: [match, excludedMatch],
      historicalMatches: [match, excludedMatch],
      linkedPredictions: [prediction],
      todayPredictions: [prediction, excludedPrediction],
      coupons: [{
        id: "coupon-1",
        owner_id: "owner-1",
        scan_run_id: null,
        name: "MONEYBALL #1",
        coupon_type: "MAIN",
        status: "pending",
        target_legs: 1,
        combined_odds: null,
        total_odds: null,
        stake: 4,
        potential_return: 10,
        created_at: "2026-12-16T08:30:00.000Z",
        settled_at: null,
        notes: null,
        source_class: "MODEL",
      }],
      legs: [{
        id: "leg-1",
        owner_id: "owner-1",
        coupon_id: "coupon-1",
        prediction_id: "prediction-1",
        leg_number: 1,
        odds: null,
        status: "pending",
        created_at: "2026-12-16T08:30:00.000Z",
        match_id: null,
      }],
      results: [{
        id: "result-1",
        owner_id: "owner-1",
        match_id: "match-1",
        home_score: 2,
        away_score: 0,
        outcome_1x2: "1",
        verified: 1,
        source: "official",
        finished_at: "2026-12-16T20:00:00.000Z",
        verified_at: "2026-12-16T20:05:00.000Z",
        created_at: "2026-12-16T20:00:00.000Z",
      }],
    });

    expect(page.matches.map((item) => item.id)).toEqual(["match-1"]);
    expect(page.predictions.map((item) => item.id)).toEqual(["prediction-1"]);
    expect(page.coupons).toHaveLength(1);
    expect(page.coupons[0]?.combined_odds).toBeNull();
    expect(page.coupons[0]?.combined_probability).toBeNull();
    expect(page.legs[0]?.match_id).toBe("match-1");
    expect(page.legs[0]?.odds).toBeNull();
    expect(page.legs[0]?.probability).toBeNull();
    expect(page.legs[0]?.pick).toBe("—");
    expect(page.legs[0]?.prediction_type).toBeNull();
    expect(page.results[0]?.home_goals).toBe(2);
    expect(page.results[0]?.settled_at).toBe("2026-12-16T20:00:00.000Z");
  });

  it("includes tomorrow fixture predictions in the coupon candidate page beside today's matches", () => {
    const tomorrowMatch = {
      ...match,
      id: "match-tomorrow",
      external_id: "fixture-tomorrow",
      home_team: "Liverpool",
      away_team: "Everton",
      kickoff_at: "2026-12-17T19:00:00.000Z",
      kickoff_date: "2026-12-17",
    };
    const tomorrowPrediction = {
      ...prediction,
      id: "prediction-tomorrow",
      match_id: "match-tomorrow",
      created_at: "2026-12-16T08:30:00.000Z",
    };

    const page = buildD1CouponPageData({
      todayMatches: [match, tomorrowMatch],
      historicalMatches: [],
      linkedPredictions: [],
      todayPredictions: [prediction, tomorrowPrediction],
      coupons: [],
      legs: [],
      results: [],
    });

    expect(page.matches.map((item) => item.id)).toEqual(["match-1", "match-tomorrow"]);
    expect(page.predictions.map((item) => item.id)).toEqual(["prediction-1", "prediction-tomorrow"]);
  });

  it("parses serialized JSON coverage and boolean values from SQLite rows", () => {
    const row = normalizeD1Prediction(prediction);
    expect(row.data_coverage).toEqual({ books: 3, model_coverage: 72 });
    expect(row.verified).toBe(true);
    expect(row.prediction_type).toBe("1X2");
    expect(row.pick).toBe("1");
    expect(row.selection_status).toBe("WYBRANY");
  });

  it("never backfills missing saved odds or probabilities from a mutable linked prediction", () => {
    const normalized = normalizeD1CouponLeg({
      id: "leg-no-price-snapshot",
      owner_id: "owner-1",
      coupon_id: "coupon-1",
      prediction_id: "prediction-1",
      leg_number: 1,
      odds: null,
      status: "pending",
      created_at: "2026-12-17T08:30:00.000Z",
      match_id: "match-1",
      prediction_type: null,
      pick: null,
      probability: null,
    }, {
      ...prediction,
      market: "1X2",
      selection: "1",
      odds: 1.85,
      probability: 88,
    } as never);

    expect(normalized.match_id).toBe("match-1");
    expect(normalized.odds).toBeNull();
    expect(normalized.probability).toBeNull();
    expect(normalized.prediction_type).toBeNull();
    expect(normalized.pick).toBe("—");
  });

  it("prefers saved leg market and pick when linked prediction enrichment is blank or stale", () => {
    const normalized = normalizeD1CouponLeg({
      id: "leg-snapshot",
      owner_id: "owner-1",
      coupon_id: "coupon-1",
      prediction_id: "prediction-1",
      leg_number: 1,
      odds: 1.65,
      status: "pending",
      created_at: "2026-12-17T08:30:00.000Z",
      match_id: "stale-match-id",
      prediction_type: "GOALS",
      pick: "OVER_2.5",
      probability: 76,
    }, {
      ...prediction,
      market: "—",
      selection: "—",
      match_id: "match-1",
    } as never);
    expect(normalized.prediction_type).toBe("GOALS");
    expect(normalized.pick).toBe("OVER_2.5");
    expect(normalized.match_id).toBe("match-1");
  });

  it("keeps the original coupon selection when a linked prediction was later changed", () => {
    const normalized = normalizeD1CouponLeg({
      id: "leg-frozen",
      owner_id: "owner-1",
      coupon_id: "coupon-1",
      prediction_id: "prediction-1",
      leg_number: 1,
      odds: 1.65,
      status: "pending",
      created_at: "2026-12-17T08:30:00.000Z",
      match_id: "match-1",
      prediction_type: "GOALS",
      pick: "OVER_2.5",
      probability: 76,
    }, {
      ...prediction,
      market: "1X2",
      selection: "1",
      match_id: "match-1",
    } as never);
    expect(normalized.prediction_type).toBe("GOALS");
    expect(normalized.pick).toBe("OVER_2.5");
  });

  it("preserves the stored market, selection and probability when a prediction row has no enrichment", () => {
    const goals = normalizeD1CouponLeg({
      id: "leg-goals",
      owner_id: "owner-1",
      coupon_id: "coupon-1",
      prediction_id: "prediction-archived",
      leg_number: 1,
      odds: 1.48,
      status: "pending",
      created_at: "2026-12-16T08:30:00.000Z",
      match_id: "match-1",
      prediction_type: "GOALS",
      pick: "OVER_2.5",
      probability: 77,
    });
    const doubleChance = normalizeD1CouponLeg({
      id: "leg-dc",
      owner_id: "owner-1",
      coupon_id: "coupon-2",
      prediction_id: "prediction-dc",
      leg_number: 1,
      odds: 1.42,
      status: "pending",
      created_at: "2026-12-16T08:30:00.000Z",
      match_id: "match-1",
      prediction_type: "DC",
      pick: "X2",
      probability: 74,
    });
    expect(goals.prediction_type).toBe("GOALS");
    expect(goals.pick).toBe("OVER_2.5");
    expect(goals.probability).toBe(77);
    expect(doubleChance.prediction_type).toBe("DC");
    expect(doubleChance.pick).toBe("X2");
    expect(doubleChance.probability).toBe(74);
  });

  it("uses the calibrated coupon-leg probabilities instead of raw linked model probabilities", () => {
    const matches = ["match-a", "match-b", "match-c"].map((id, index) => ({
      ...match,
      id,
      home_team: ["Arsenal", "Liverpool", "Club Brugge"][index],
      away_team: ["Chelsea", "Everton", "KAA Gent"][index],
    }));
    const predictions = matches.map((item, index) => ({
      ...prediction,
      id: "prediction-" + index,
      match_id: item.id,
      probability: 82,
    }));
    const effectiveProbabilities = [70, 71, 72];
    const page = buildD1CouponPageData({
      todayMatches: matches,
      historicalMatches: matches,
      linkedPredictions: predictions,
      todayPredictions: [],
      coupons: [{
        id: "coupon-calibrated",
        owner_id: "owner-1",
        name: "MONEYBALL AUTO MEGA #1",
        coupon_type: "MEGA",
        status: "pending",
        target_legs: 3,
        combined_odds: 3.5,
        total_odds: 3.5,
        stake: 5,
        potential_return: 17.5,
        created_at: "2026-12-16T08:30:00.000Z",
        settled_at: null,
        source_class: "MODEL",
      }],
      legs: effectiveProbabilities.map((probability, index) => ({
        id: "leg-" + index,
        owner_id: "owner-1",
        coupon_id: "coupon-calibrated",
        prediction_id: "prediction-" + index,
        leg_number: index + 1,
        odds: 1.52,
        status: "pending",
        created_at: "2026-12-16T08:30:00.000Z",
        match_id: matches[index]!.id,
        prediction_type: "1X2",
        pick: "1",
        probability,
      })),
      results: [],
    });

    expect(page.coupons).toHaveLength(1);
    expect(page.coupons[0]?.combined_probability).toBe(35.78);
    expect(page.coupons[0]?.combined_probability).not.toBeCloseTo(82 ** 3 / 10_000, 1);
  });

  it("keeps a saved coupon visible with incomplete financial snapshots when its linked prediction row is missing", () => {
    const page = buildD1CouponPageData({
      todayMatches: [match],
      historicalMatches: [match],
      linkedPredictions: [],
      todayPredictions: [],
      coupons: [{
        id: "coupon-snapshot",
        owner_id: "owner-1",
        name: "MONEYBALL #snapshot",
        coupon_type: "MAIN",
        status: "pending",
        target_legs: 1,
        combined_odds: 1.65,
        total_odds: 1.65,
        stake: 5,
        potential_return: 8.25,
        created_at: "2026-12-17T08:30:00.000Z",
        settled_at: null,
        source_class: "MODEL",
      }],
      legs: [{
        id: "leg-snapshot",
        owner_id: "owner-1",
        coupon_id: "coupon-snapshot",
        prediction_id: "archived-prediction",
        leg_number: 1,
        odds: 1.65,
        status: "pending",
        created_at: "2026-12-17T08:30:00.000Z",
        match_id: "match-1",
        prediction_type: "GOALS",
        pick: "OVER_2.5",
        probability: 76,
      }],
      results: [],
    });

    expect(page.coupons).toHaveLength(1);
    expect(page.coupons[0]?.id).toBe("coupon-snapshot");
    // Decision identity is preserved without consulting the deleted prediction.
    expect(page.coupons[0]?.combined_probability).toBe(76);
    expect(page.legs[0]?.pick).toBe("OVER_2.5");
    expect(page.legs[0]?.prediction_type).toBe("GOALS");
    expect(page.legs[0]?.match_id).toBe("match-1");
  });

  it("does not calculate an AKO for a Jackpot with fewer than three saved legs", () => {
    const matches = [
      match,
      { ...match, id: "match-2", home_team: "Liverpool", away_team: "Everton" },
    ];
    const page = buildD1CouponPageData({
      todayMatches: matches,
      historicalMatches: matches,
      linkedPredictions: [],
      todayPredictions: [],
      coupons: [{
        id: "jackpot-incomplete",
        owner_id: "owner-1",
        name: "JACKPOT #incomplete",
        coupon_type: "JACKPOT",
        status: "pending",
        target_legs: 3,
        combined_odds: 4.5,
        total_odds: 4.5,
        stake: 5,
        potential_return: 22.5,
        created_at: "2026-12-17T08:30:00.000Z",
        settled_at: null,
        source_class: "MODEL",
      }],
      legs: matches.map((item, index) => ({
        id: "jackpot-leg-" + index,
        owner_id: "owner-1",
        coupon_id: "jackpot-incomplete",
        prediction_id: "archived-prediction-" + index,
        leg_number: index + 1,
        odds: index === 0 ? 1.5 : 1.6,
        status: "pending",
        created_at: "2026-12-17T08:30:00.000Z",
        match_id: item.id,
        prediction_type: "1X2",
        pick: "1",
        probability: 70,
      })),
      results: [],
    });

    expect(page.coupons).toHaveLength(1);
    expect(page.coupons[0]?.combined_odds).toBeNull();
    expect(page.coupons[0]?.combined_probability).toBeNull();
  });

  it("does not include a coupon if a linked prediction is missing from the imported owner data", () => {
    const page = buildD1CouponPageData({
      todayMatches: [match],
      historicalMatches: [match],
      linkedPredictions: [],
      todayPredictions: [],
      coupons: [{
        id: "coupon-1",
        owner_id: "owner-1",
        name: "MONEYBALL #1",
        coupon_type: "MAIN",
        status: "pending",
        target_legs: 1,
        created_at: "2026-12-16T08:30:00.000Z",
      }],
      legs: [{
        id: "leg-1",
        owner_id: "owner-1",
        coupon_id: "coupon-1",
        prediction_id: "missing-prediction",
        leg_number: 1,
        status: "pending",
        created_at: "2026-12-16T08:30:00.000Z",
      }],
      results: [],
    });

    expect(page.coupons).toEqual([]);
    expect(page.legs).toEqual([]);
  });
});
