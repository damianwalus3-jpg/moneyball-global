import { describe, expect, it } from "vitest";
import {
  buildMonthlyCouponTrend,
  couponMatchesAnalyticsFilter,
  couponMatchesExactGroup,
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

  it("keeps every coupon type in its own exact statistics group", () => {
    expect(couponMatchesExactGroup("MAIN", "MAIN")).toBe(true);
    expect(couponMatchesExactGroup("MEGA", "MEGA")).toBe(true);
    expect(couponMatchesExactGroup("EXTRA", "EXTRA")).toBe(true);
    expect(couponMatchesExactGroup("EXTRA", "MEGA")).toBe(false);
    expect(couponMatchesExactGroup("JACKPOT", "JACKPOT")).toBe(true);
    expect(couponMatchesExactGroup("TADZIA", "TADZIA")).toBe(true);
    expect(couponMatchesExactGroup("TADZIA", "OTHER")).toBe(false);
    expect(couponMatchesExactGroup("TEST", "TEST")).toBe(true);
    expect(couponMatchesExactGroup("LEGACY", "OTHER")).toBe(true);
    expect(couponMatchesExactGroup("TEST", "OTHER")).toBe(false);
  });

  it("groups legacy EXTRA coupons into MEGA without merging TEST", () => {
    expect(getCouponAnalyticsType("EXTRA")).toBe("MEGA");
    expect(couponMatchesAnalyticsFilter("EXTRA", "MEGA")).toBe(true);
    expect(couponMatchesAnalyticsFilter("TEST", "MEGA")).toBe(false);
    expect(getCouponAnalyticsType("TEST")).toBe("OTHER");
    expect(getCouponAnalyticsType("TADZIA")).toBe("TADZIA");
    expect(couponMatchesAnalyticsFilter("TADZIA", "TADZIA")).toBe(true);
    expect(couponMatchesAnalyticsFilter("TADZIA", "MEGA")).toBe(false);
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
      totalReturned: 12,
      totalStaked: 10,
      netProfit: 2,
      roi: 20,
    });
  });

  it("reports gross paid winnings separately from net profit and excludes void refunds", () => {
    expect(summarizeCoupons([
      coupon("won", "MEGA", "won", 5, 12.5),
      coupon("lost", "MEGA", "lost", 5, 0),
      coupon("void", "MEGA", "void", 5, 5),
      coupon("cancelled", "MEGA", "cancelled", 5, 5),
    ])).toMatchObject({
      won: 1,
      lost: 1,
      void: 1,
      cancelled: 1,
      totalReturned: 12.5,
      totalStaked: 10,
      netProfit: 2.5,
      roi: 25,
      financialRecordsMissing: 0,
    });
  });

  it("does not invent a financial result when a winning payout is missing", () => {
    expect(summarizeCoupons([
      coupon("1", "JACKPOT", "won", 5, null),
      coupon("2", "JACKPOT", "lost", 5, 0),
    ])).toMatchObject({
      settled: 2,
      winRate: 50,
      totalReturned: null,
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
      totalReturned: null,
      netProfit: null,
      totalStaked: null,
      roi: null,
    });
  });
  it("builds a unique monthly hit-rate history using Brussels settlement dates", () => {
    const rows = [
      { ...coupon("1", "MAIN", "won"), created_at: "2026-10-31T23:30:00Z", settled_at: "2026-11-01T00:30:00+01:00" },
      { ...coupon("2", "MAIN", "lost"), created_at: "2026-11-10T12:00:00Z", settled_at: "2026-11-10T12:00:00+01:00" },
      { ...coupon("2", "MAIN", "lost"), created_at: "2026-11-10T12:00:00Z", settled_at: "2026-11-10T12:00:00+01:00" },
      { ...coupon("3", "MAIN", "pending"), created_at: "2026-11-12T12:00:00+01:00" },
      { ...coupon("4", "MAIN", "won"), created_at: "2026-12-01T12:00:00+01:00" },
    ];
    expect(buildMonthlyCouponTrend(rows)).toMatchObject([
      { key: "2026-11", won: 1, lost: 1, settled: 2, winRate: 50 },
      { key: "2026-12", won: 1, lost: 0, settled: 1, winRate: 100 },
    ]);
  });

});