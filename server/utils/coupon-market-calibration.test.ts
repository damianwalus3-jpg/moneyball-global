import { describe, expect, it } from "vitest";
import {
  buildCouponMarketCalibrationProfiles,
  calibrateCouponLegProbability,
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
    source_class: "MODEL",
  }));
}

describe("coupon market calibration", () => {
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
    expect(profiles).toHaveLength(1);
    expect(profiles[0]?.sample).toBe(30);
    expect(profiles[0]?.mean_predicted_probability_percent).toBe(79.7);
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
