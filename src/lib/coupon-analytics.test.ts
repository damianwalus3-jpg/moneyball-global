import { describe, expect, it } from "vitest";
import {
  couponMatchesAnalyticsFilter,
  getCouponAnalyticsType,
  summarizeCoupons,
  type CouponAnalyticsRecord,
} from "./coupon-analytics";

function coupon(
  id: string,
  coupon_type: CouponAnalyticsRecord["coupon_type"],
  status: CouponAnalyticsRecord["status"],
  stake: number | null = 5,
  potential_return: number | null = 10,
): CouponAnalyticsRecord {
  return { id, coupon_type, status, stake, potential_return };
}

describe("coupon analytics", () => {
  it("counts unique coupon IDs only once", () => {
    const rows = [
      coupon("same", "MAIN", "won"),
      coupon("same", "MAIN", "won"),
      coupon("other", "MAIN", "lost"),
    ];
    expect(summarizeCoupons(rows)).toMatchObject({
      total: 2,
      settled: 2,
      won: 1,
      lost: 1,
      winRate: 50,
    });
  });

  it("groups legacy EXTRA coupons into MEGA without merging TEST", () => {
    expect(getCouponAnalyticsType("EXTRA")).toBe("MEGA");
    expect(couponMatchesAnalyticsFilter("EXTRA", "MEGA")).toBe(true);
    expect(couponMatchesAnalyticsFilter("TEST", "MEGA")).toBe(false);
    expect(getCouponAnalyticsType("TEST")).toBe("OTHER");
  });

  it("excludes pending, void and cancelled coupons from hit rate", () => {
    expect(summarizeCoupons([
      coupon("1", "MAIN", "won"),
      coupon("2", "MAIN", "lost"),
      coupon("3", "MAIN", "pending"),
      coupon("4", "MAIN", "void"),
      coupon("5", "MAIN", "cancelled"),
    ])).toMatchObject({
      total: 5,
      settled: 2,
      pending: 1,
      void: 1,
      cancelled: 1,
      winRate: 50,
    });
  });

  it("calculates net result and ROI from stored stake and payout", () => {
    expect(summarizeCoupons([
      coupon("1", "MEGA", "won", 5, 12),
      coupon("2", "MEGA", "lost", 5, 0),
    ])).toMatchObject({
      totalStaked: 10,
      netProfit: 2,
      roi: 20,
    });
  });

  it("does not invent a financial result when a winning payout is missing", () => {
    expect(summarizeCoupons([
      coupon("1", "JACKPOT", "won", 5, null),
      coupon("2", "JACKPOT", "lost", 5, 0),
    ])).toMatchObject({
      settled: 2,
      winRate: 50,
      netProfit: null,
      totalStaked: null,
      roi: null,
      financialRecordsMissing: 1,
    });
  });

  it("shows an empty rate when no decisive coupon has settled", () => {
    expect(summarizeCoupons([coupon("1", "MAIN", "pending")])).toMatchObject({
      total: 1,
      settled: 0,
      winRate: null,
      roi: null,
    });
  });
});
