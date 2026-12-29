import { describe, expect, it } from "vitest";
import {
  buildCouponMarketCalibrationProfiles,
  calibrateCouponLegProbability,
  getCouponCandidateDecisionProbability,
  hasCouponEligibleEuropeanCalibrationEvidence,
  type CouponMarketCalibrationRow,
} from "../../src/lib/coupon-market-calibration";
import { hasMinimumCouponExpectedValue, hasMinimumJackpotLegProbability } from "../../src/lib/domain";

const NOW = Date.parse("2026-12-21T12:00:00.000Z");

function rows(
  market: string,
  selection: string,
  sample: number,
  wins: number,
  probability: number,
): CouponMarketCalibrationRow[] {
  return Array.from({ length: sample }, (_, index) => ({
    id: market + "-" + selection + "-" + index,
    match_id: "fixture-" + index,
    market,
    selection,
    probability,
    settlement_status: index < wins ? "won" : "lost",
    verified: 1,
    created_at: new Date(NOW - (sample - index) * 60_000).toISOString(),
    settled_at: new Date(NOW - (sample - index) * 60_000).toISOString(),
    source_class: "MODEL",
    data_coverage: {
      fixture_scope: "europe",
      global_analysis_only: false,
      home_history_matches: 12,
      away_history_matches: 11,
      model_coverage: 75,
    },
  }));
}

describe("coupon market calibration", () => {
  it("uses only the current EUROPA-eligible history cohort: 10 matches per team and 55% coverage", () => {
    const valid = {
      fixture_scope: "europe",
      home_history_matches: 10,
      away_history_matches: 10,
      model_coverage: 55,
    };
    expect(hasCouponEligibleEuropeanCalibrationEvidence(valid)).toBe(true);
    expect(hasCouponEligibleEuropeanCalibrationEvidence(JSON.stringify(valid))).toBe(true);
    expect(hasCouponEligibleEuropeanCalibrationEvidence({ ...valid, home_history_matches: 9 })).toBe(false);
    expect(hasCouponEligibleEuropeanCalibrationEvidence({ ...valid, away_history_matches: 9 })).toBe(false);
    expect(hasCouponEligibleEuropeanCalibrationEvidence({ ...valid, model_coverage: 54.99 })).toBe(false);
    expect(hasCouponEligibleEuropeanCalibrationEvidence({ ...valid, fixture_scope: "global" })).toBe(false);
    expect(hasCouponEligibleEuropeanCalibrationEvidence({ ...valid, fixture_scope: "" })).toBe(false);
    expect(hasCouponEligibleEuropeanCalibrationEvidence({ home_history_matches: 12, away_history_matches: 12, model_coverage: 75 })).toBe(false);
    expect(hasCouponEligibleEuropeanCalibrationEvidence({ ...valid, global_analysis_only: true })).toBe(false);
    expect(hasCouponEligibleEuropeanCalibrationEvidence({ ...valid, fixture_scope: "europe", global_analysis_only: false })).toBe(true);
    expect(hasCouponEligibleEuropeanCalibrationEvidence(null)).toBe(false);
    expect(hasCouponEligibleEuropeanCalibrationEvidence("{broken-json")).toBe(false);
  });

  it("excludes short-history or GLOBAL forecasts from calibration rather than contaminating coupon reliability", () => {
    const eligible = rows("DOUBLE_CHANCE", "1X", 30, 18, 78);
    const ineligible = [
      { ...eligible[0]!, id: "short-home", match_id: "short-home", data_coverage: { fixture_scope: "europe", home_history_matches: 9, away_history_matches: 12, model_coverage: 90 }, created_at: new Date(NOW - 1).toISOString() },
      { ...eligible[1]!, id: "short-away", match_id: "short-away", data_coverage: { fixture_scope: "europe", home_history_matches: 12, away_history_matches: 9, model_coverage: 90 }, created_at: new Date(NOW - 2).toISOString() },
      { ...eligible[2]!, id: "low-coverage", match_id: "low-coverage", data_coverage: { fixture_scope: "europe", home_history_matches: 12, away_history_matches: 12, model_coverage: 54 }, created_at: new Date(NOW - 3).toISOString() },
      { ...eligible[3]!, id: "global", match_id: "global", data_coverage: { fixture_scope: "global", global_analysis_only: true, home_history_matches: 12, away_history_matches: 12, model_coverage: 90 }, created_at: new Date(NOW - 4).toISOString() },
    ];
    const profiles = buildCouponMarketCalibrationProfiles([...eligible, ...ineligible], NOW);
    expect(profiles.filter(profile => profile.level === "MARKET_SELECTION")).toHaveLength(1);
    expect(profiles.find(profile => profile.level === "MARKET_SELECTION")?.sample).toBe(30);
  });
  it("applies a shrinkage haircut to a materially overconfident market with 30+ prior outcomes", () => {
    const profiles = buildCouponMarketCalibrationProfiles(
      rows("DOUBLE_CHANCE", "1X", 57, 32, 81.8),
      NOW,
    );
    const decision = calibrateCouponLegProbability(82, "DOUBLE_CHANCE", "1X", profiles);

    expect(decision.calibration_sample).toBe(57);
    expect(decision.haircut_percentage_points).toBeGreaterThan(10);
    expect(decision.effective_probability).toBeLessThan(72);
    expect(decision.effective_probability).toBeLessThan(decision.model_probability);
  });

  it("reuses the first calibration decision instead of applying the same haircut twice", () => {
    const profiles = buildCouponMarketCalibrationProfiles(
      rows("GOALS", "OVER_2.5", 30, 23, 80),
      NOW,
    );
    const firstDecision = calibrateCouponLegProbability(80, "GOALS", "OVER_2.5", profiles);
    const candidateProbability = firstDecision.effective_probability;

    const decisionProbability = getCouponCandidateDecisionProbability(
      candidateProbability,
      firstDecision,
    );
    const accidentalSecondHaircut = calibrateCouponLegProbability(
      candidateProbability,
      "GOALS",
      "OVER_2.5",
      profiles,
    ).effective_probability;

    expect(decisionProbability).toBeCloseTo(firstDecision.effective_probability, 10);
    expect(decisionProbability).toBeGreaterThan(accidentalSecondHaircut);
    expect(firstDecision.haircut_percentage_points).toBeGreaterThan(0);
  });

  it("uses the same correction before EV and JACKPOT probability checks for X2 and goal markets", () => {
    const profiles = buildCouponMarketCalibrationProfiles([
      ...rows("DOUBLE_CHANCE", "X2", 30, 14, 78.8),
      ...rows("GOALS", "OVER_2.5", 49, 23, 75.2),
    ], NOW);
    const x2 = calibrateCouponLegProbability(80, "DOUBLE_CHANCE", "X2", profiles);
    const over25 = calibrateCouponLegProbability(75.2, "GOALS", "OVER_2.5", profiles);

    expect(x2.effective_probability).toBeLessThan(70);
    expect(over25.effective_probability).toBeLessThan(65);
  });

  it("does not calibrate a group before 30 observations", () => {
    const profiles = buildCouponMarketCalibrationProfiles(
      rows("GOALS", "BTTS_NO", 29, 12, 73.5),
      NOW,
    );
    const decision = calibrateCouponLegProbability(80, "GOALS", "BTTS_NO", profiles);

    expect(decision.calibration_sample).toBe(29);
    expect(decision.haircut_percentage_points).toBe(0);
    expect(decision.effective_probability).toBe(80);
  });

  it("never boosts a market that performed better than its model probability", () => {
    const profiles = buildCouponMarketCalibrationProfiles(
      rows("GOALS", "OVER_1.5", 40, 38, 90.2),
      NOW,
    );
    const decision = calibrateCouponLegProbability(82, "GOALS", "OVER_1.5", profiles);

    expect(decision.haircut_percentage_points).toBe(0);
    expect(decision.effective_probability).toBe(82);
  });

  it("does not use a forecast result until its settlement time is strictly before the target kickoff", () => {
    const base = rows("1X2", "1", 30, 18, 78).map(row => ({
      ...row,
      settled_at: new Date(NOW - 60_000).toISOString(),
    }));
    base[0]!.settled_at = new Date(NOW + 60_000).toISOString();
    base[1]!.settled_at = new Date(NOW).toISOString();

    const profiles = buildCouponMarketCalibrationProfiles(base, NOW);
    expect(profiles.find(profile => profile.level === "MARKET_SELECTION")?.sample).toBe(28);
  });

  it("does not infer settlement time from forecast creation when verified result time is missing", () => {
    const base = rows("1X2", "1", 30, 18, 78);
    base[0]!.settled_at = null;
    base[1]!.settled_at = null;

    const profiles = buildCouponMarketCalibrationProfiles(base, NOW);
    expect(profiles.find(profile => profile.level === "MARKET_SELECTION")?.sample).toBe(28);
  });

  it("uses the latest duplicate forecast for a fixture and excludes invalid or future results", () => {
    const base = rows("GOALS", "OVER_2.5", 30, 15, 80);
    base.push({
      ...base[0]!,
      id: "latest",
      probability: 70,
      settlement_status: "lost",
      created_at: new Date(NOW - 1).toISOString(),
    });
    base.push({
      ...base[1]!,
      id: "unverified",
      verified: 0,
      created_at: new Date(NOW - 2).toISOString(),
    });
    base.push({
      ...base[2]!,
      id: "paper",
      source_class: "PAPER",
      created_at: new Date(NOW - 3).toISOString(),
    });
    base.push({
      ...base[4]!,
      id: "test",
      source_class: "TEST",
      created_at: new Date(NOW - 4).toISOString(),
    });
    base.push({
      ...base[3]!,
      id: "future",
      created_at: new Date(NOW + 60_000).toISOString(),
    });

    const profiles = buildCouponMarketCalibrationProfiles(base, NOW);
    const overall = profiles.find(profile => profile.level === "MARKET_SELECTION");
    expect(overall?.sample).toBe(30);
    expect(overall?.mean_predicted_probability_percent).toBe(79.7);
  });


  it("uses a 5-point probability band only when that band has at least 50 prior outcomes", () => {
    const lowBand = rows("GOALS", "OVER_2.5", 50, 20, 72);
    const highBand = rows("GOALS", "OVER_2.5", 50, 42, 82).map((row, index) => ({
      ...row,
      id: "high-" + index,
      match_id: "high-fixture-" + index,
    }));
    const profiles = buildCouponMarketCalibrationProfiles([...lowBand, ...highBand], NOW);
    const low = calibrateCouponLegProbability(72, "GOALS", "OVER_2.5", profiles);
    const high = calibrateCouponLegProbability(82, "GOALS", "OVER_2.5", profiles);

    expect(low.probability_band).toBe("70-75");
    expect(high.probability_band).toBe("80-85");
    expect(low.calibration_level).toBe("MARKET_SELECTION_BAND");
    expect(high.calibration_level).toBe("MARKET_SELECTION_BAND");
    expect(low.calibration_sample).toBe(50);
    expect(high.calibration_sample).toBe(50);
    expect(low.effective_probability).toBeLessThan(high.effective_probability);
  });

  it("uses the established market-only profile in LEGACY mode instead of EUROPA band profiles", () => {
    const lowBand = rows("GOALS", "OVER_2.5", 50, 20, 72);
    const highBand = rows("GOALS", "OVER_2.5", 50, 42, 82).map((row, index) => ({
      ...row,
      id: "legacy-high-" + index,
      match_id: "legacy-high-fixture-" + index,
    }));
    const profiles = buildCouponMarketCalibrationProfiles([...lowBand, ...highBand], NOW);
    const legacy = calibrateCouponLegProbability(82, "GOALS", "OVER_2.5", profiles, undefined, "LEGACY");
    const europa = calibrateCouponLegProbability(82, "GOALS", "OVER_2.5", profiles, null, "EUROPA");
    expect(legacy.calibration_level).toBe("MARKET_SELECTION");
    expect(legacy.calibration_sample).toBe(100);
    expect(europa.calibration_level).toBe("MARKET_SELECTION_BAND");
    expect(europa.calibration_sample).toBe(50);
  });

  it("prefers competition-specific calibration when the league and probability band meet 50 observations", () => {
    const premier = rows("1X2", "1", 50, 25, 75).map(row => ({
      ...row,
      competition: "Premier League",
      match_id: "premier-" + row.match_id,
    }));
    const laLiga = rows("1X2", "1", 55, 42, 75).map(row => ({
      ...row,
      id: "laliga-" + row.id,
      match_id: "laliga-" + row.match_id,
      competition: "La Liga",
    }));
    const profiles = buildCouponMarketCalibrationProfiles([...premier, ...laLiga], NOW);
    const decision = calibrateCouponLegProbability(75, "1X2", "1", profiles, "Premier League");

    expect(decision.calibration_level).toBe("COMPETITION_MARKET_BAND");
    expect(decision.calibration_competition).toBe("PREMIER LEAGUE");
    expect(decision.calibration_sample).toBe(50);
  });

  it("falls back to the wider market profile when a league sample is below 50", () => {
    const premier = rows("1X2", "1", 30, 12, 75).map(row => ({
      ...row,
      competition: "Premier League",
    }));
    const other = rows("1X2", "1", 25, 18, 75).map(row => ({
      ...row,
      id: "other-" + row.id,
      match_id: "other-" + row.match_id,
      competition: "La Liga",
    }));
    const profiles = buildCouponMarketCalibrationProfiles([...premier, ...other], NOW);
    const decision = calibrateCouponLegProbability(75, "1X2", "1", profiles, "Premier League");

    expect(decision.calibration_level).toBe("MARKET_SELECTION_BAND");
    expect(decision.calibration_sample).toBe(55);
  });

  it("keeps decision precision below the display rounding boundary for JACKPOT P and coupon EV", () => {
    const nearJackpotThreshold = calibrateCouponLegProbability(74.96, "GOALS", "OVER_2.5", []);
    expect(nearJackpotThreshold.effective_probability).toBe(74.96);
    expect(hasMinimumJackpotLegProbability(nearJackpotThreshold.effective_probability)).toBe(false);

    const nearEvThreshold = calibrateCouponLegProbability(69.55, "GOALS", "OVER_2.5", []);
    expect(nearEvThreshold.effective_probability).toBe(69.55);
    expect(hasMinimumCouponExpectedValue({
      probability: nearEvThreshold.effective_probability,
      odds: 1.48,
    } as never, 0.03)).toBe(false);
  });

  it("uses the unrounded market overconfidence gap when calculating the reliability haircut", () => {
    const profiles = buildCouponMarketCalibrationProfiles(
      rows("GOALS", "OVER_2.5", 30, 23, 80),
      NOW,
    );
    const decision = calibrateCouponLegProbability(80, "GOALS", "OVER_2.5", profiles);
    const exactGap = 80 - (23 / 30 * 100);
    const exactHaircut = exactGap * (30 / (30 + 30));
    expect(decision.haircut_percentage_points).toBeCloseTo(exactHaircut, 8);
    expect(decision.effective_probability).toBeCloseTo(80 - exactHaircut, 8);
  });

  it("clamps malformed model probabilities and never returns more than the raw probability", () => {
    expect(calibrateCouponLegProbability(-5, "GOALS", "OVER_2.5", []).effective_probability).toBe(0);
    expect(calibrateCouponLegProbability(120, "GOALS", "OVER_2.5", []).effective_probability).toBe(100);
  });
});
