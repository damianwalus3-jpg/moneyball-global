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
  recorded_return: number | null = String(status).toLowerCase() === "won"
    ? potential_return
    : ["void", "cancelled", "canceled"].includes(String(status).toLowerCase()) ? stake : null,
  return_transaction_count = ["won", "void", "cancelled", "canceled"].includes(String(status).toLowerCase()) ? 1 : 0,
  source_class: string | null = "USER",
): CouponAnalyticsRecord {
  return { id, coupon_type, status, stake, potential_return, recorded_return, return_transaction_count, source_class };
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

  it("uses the actual recorded return, not the forecast potential_return, for winnings and net profit", () => {
    expect(summarizeCoupons([
      coupon("1", "MEGA", "won", 5, 10, 12.5, 1),
      coupon("2", "MEGA", "lost", 5, 0, null, 0),
    ])).toMatchObject({
      totalStaked: 10,
      grossWinnings: 12.5,
      totalReturned: 12.5,
      refunds: 0,
      netProfit: 2.5,
      roi: 25,
      financialRecordsMissing: 0,
    });
  });

  it("counts void and cancelled stakes as refunds, not as winnings", () => {
    expect(summarizeCoupons([
      coupon("1", "TADZIA", "won", 5, 15, 12, 1),
      coupon("2", "TADZIA", "lost", 5, 0, null, 0),
      coupon("3", "TADZIA", "void", 5, 5, 5, 1),
      coupon("4", "TADZIA", "cancelled", 5, 5, 5, 1),
    ])).toMatchObject({
      totalStaked: 20,
      grossWinnings: 12,
      refunds: 10,
      totalReturned: 22,
      netProfit: 2,
      roi: 10,
      financialRecordsMissing: 0,
    });
  });

  it("does not invent a financial result when a winning return transaction is missing", () => {
    expect(summarizeCoupons([
      coupon("1", "JACKPOT", "won", 5, 20, null, 0),
      coupon("2", "JACKPOT", "lost", 5, 0, null, 0),
    ])).toMatchObject({
      settled: 2,
      winRate: 50,
      grossWinnings: null,
      netProfit: null,
      totalStaked: null,
      roi: null,
      financialRecordsMissing: 1,
    });
  });

  it("keeps PAPER coupon stakes and returns outside official financial totals", () => {
    expect(summarizeCoupons([
      coupon("1", "TEST", "won", 5, 50, 50, 1, "PAPER"),
      coupon("2", "TEST", "lost", 5, 0, null, 0, "USER"),
    ])).toMatchObject({
      won: 1,
      lost: 1,
      grossWinnings: 0,
      totalStaked: 5,
      totalReturned: 0,
      netProfit: -5,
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