import { describe, expect, it } from "vitest";
import {
  buildCouponPackageQualityReport,
  type SettledCouponPackageRow,
} from "./d1-coupon-package-quality";

function coupon(
  id: string,
  type: string,
  overrides: Record<string, unknown> = {},
): SettledCouponPackageRow {
  const legCount = type === "MAIN" ? 1 : type === "JACKPOT" ? 4 : 3;
  const status = "won";
  return {
    id,
    coupon_type: type,
    status,
    target_legs: type === "MAIN" ? 1 : 3,
    leg_count: legCount,
    won_legs: legCount,
    lost_legs: 0,
    void_legs: 0,
    pending_legs: 0,
    combined_probability: 70,
    source_class: "MODEL",
    created_at: "2026-12-17T10:00:00.000Z",
    ...overrides,
  } as SettledCouponPackageRow;
}

describe("settled coupon combined-probability calibration", () => {
  it("compares stored combined probability with the full-coupon outcome", () => {
    const report = buildCouponPackageQualityReport([
      coupon("main-win", "MAIN", { combined_probability: 80 }),
      coupon("main-loss", "MAIN", {
        status: "lost",
        combined_probability: 60,
        won_legs: 0,
        lost_legs: 1,
      }),
    ]);

    expect(report).toMatchObject({
      status: "insufficient_sample",
      eligible_coupons: 2,
      excluded_coupons: 0,
      minimum_sample_size: 30,
    });
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]).toMatchObject({
      coupon_type: "MAIN",
      leg_count: 1,
      sample: 2,
      wins: 1,
      losses: 1,
      hit_rate_percent: 50,
      mean_predicted_probability_percent: 70,
      calibration_gap_percentage_points: -20,
      brier_score: 0.2,
      sample_warning: true,
    });
  });

  it("calibrates only exact three-leg JACKPOT PRIME coupons and excludes legacy variable-leg rows", () => {
    const threeLeg = coupon("jackpot-prime-3", "JACKPOT", {
      leg_count: 3, won_legs: 3, combined_probability: 51.2,
    });
    const fourLeg = coupon("legacy-jackpot-4", "JACKPOT", {
      leg_count: 4, won_legs: 3, lost_legs: 1, combined_probability: 34,
      status: "lost",
    });
    const report = buildCouponPackageQualityReport([threeLeg, fourLeg]);
    expect(report.eligible_coupons).toBe(1);
    expect(report.excluded_coupons).toBe(1);
    expect(report.groups.map((group) => group.leg_count)).toEqual([3]);
    expect(report.groups[0]?.wins).toBe(1);
  });

  it("includes MEGA and TADZIA only when the saved structure is three legs", () => {
    const report = buildCouponPackageQualityReport([
      coupon("mega", "MEGA"),
      coupon("tadzia", "TADZIA"),
      coupon("bad-mega", "MEGA", { leg_count: 2, won_legs: 2, target_legs: 3 }),
    ]);
    expect(report.eligible_coupons).toBe(2);
    expect(report.excluded_coupons).toBe(1);
    expect(report.groups.map((group) => group.coupon_type)).toEqual(["MEGA", "TADZIA"]);
  });

  it("excludes paper, TEST, out-of-scope, void, pending and incomplete coupons", () => {
    const rows = [
      coupon("paper", "MEGA", { source_class: "PAPER" }),
      coupon("test", "MAIN", { coupon_type: "TEST" }),
      coupon("old", "MAIN", { created_at: "2026-12-16T22:59:59.000Z" }),
      coupon("void", "MEGA", { status: "void", won_legs: 0, void_legs: 3 }),
      coupon("pending", "MEGA", { status: "pending", won_legs: 0, pending_legs: 3 }),
      coupon("incomplete", "MEGA", { leg_count: 3, won_legs: 2, lost_legs: 0, pending_legs: 1 }),
      coupon("wrong-status", "MEGA", { status: "lost", won_legs: 3, lost_legs: 0 }),
      coupon("missing-p", "MAIN", { combined_probability: null }),
      coupon("bad-p", "MAIN", { combined_probability: 101 }),
      coupon("jackpot-21", "JACKPOT", { leg_count: 21, won_legs: 21, target_legs: 3 }),
    ];
    const report = buildCouponPackageQualityReport(rows);
    expect(report.eligible_coupons).toBe(0);
    expect(report.excluded_coupons).toBe(rows.length);
    expect(report.groups).toEqual([]);
  });

  it("deduplicates duplicate coupon IDs and marks groups reviewable only at 30 samples", () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      coupon("main-" + index, "MAIN", {
        combined_probability: 80,
        ...(index >= 15 ? {
          status: "lost",
          won_legs: 0,
          lost_legs: 1,
        } : {}),
      }),
    );
    rows.push(coupon("main-0", "MAIN", { combined_probability: 5 }));
    const report = buildCouponPackageQualityReport(rows);
    expect(report.status).toBe("reviewable");
    expect(report.eligible_coupons).toBe(30);
    expect(report.excluded_coupons).toBe(0);
    expect(report.groups[0]?.sample).toBe(30);
    expect(report.groups[0]?.hit_rate_percent).toBe(50);
    expect(report.groups[0]?.mean_predicted_probability_percent).toBe(80);
  });
});
