import { describe, expect, it } from "vitest";
import {
  buildMonthlyCouponTrend,
  couponMatchesAnalyticsFilter,
  couponMatchesExactGroup,
  getCouponAnalyticsType,
  isSettledCouponStatus,
  normalizeCouponStatus,
  summarizeCoupons,
  getCouponLedgerFinancials,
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
  return {
    id, coupon_type, status, stake, potential_return, recorded_return, return_transaction_count,
    recorded_stake: stake ?? 0,
    stake_transaction_count: stake != null && stake > 0 ? 1 : 0,
    source_class,
  };
}

describe("coupon analytics", () => {
  it("normalizes legacy canceled spellings consistently across reports and history", () => {
    expect(normalizeCouponStatus(" CANCELED ")).toBe("canceled");
    expect(normalizeCouponStatus("Cancelled")).toBe("cancelled");
    expect(normalizeCouponStatus("in play")).toBe("in_play");
    expect(isSettledCouponStatus(" CANCELED ")).toBe(true);
    expect(isSettledCouponStatus("cancelled")).toBe(true);
    expect(isSettledCouponStatus("pending")).toBe(false);
  });
  it("normalizes legacy cancelled spellings consistently across reports", () => {
    expect(normalizeCouponStatus(" CANCELED ")).toBe("canceled");
    expect(normalizeCouponStatus("cancelled")).toBe("cancelled");
    expect(normalizeCouponStatus("in play")).toBe("in_play");
    expect(isSettledCouponStatus("CANCELED")).toBe(true);
    expect(isSettledCouponStatus("cancelled")).toBe(true);
    expect(isSettledCouponStatus("won")).toBe(true);
    expect(isSettledCouponStatus("in play")).toBe(false);
    expect(summarizeCoupons([
      coupon("legacy-cancelled", "MAIN", "CANCELED", 5, 5, 5, 1),
    ])).toMatchObject({
      cancelled: 1,
      void: 0,
      refunds: 5,
      totalReturned: 5,
      totalStaked: 5,
      netProfit: 0,
      financialRecordsMissing: 0,
    });
  });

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

  it("withholds financial totals when the same coupon ID has conflicting ledger snapshots", () => {
    expect(summarizeCoupons([
      coupon("conflict", "MAIN", "won", 5, 15, 12, 1),
      coupon("conflict", "MAIN", "won", 5, 15, 13, 1),
    ])).toMatchObject({
      total: 1,
      settled: 1,
      won: 1,
      otherStatus: 0,
      grossWinnings: null,
      totalReturned: null,
      totalStaked: null,
      netProfit: null,
      roi: null,
      financialRecordsMissing: 1,
    });
  });

  it("keeps all-time hit rate and finance while excluding conflicting dates from monthly trend", () => {
    const rows = [
      { ...coupon("conflict-date", "MAIN", "won"), settled_at: "2026-11-02T10:00:00+01:00" },
      { ...coupon("conflict-date", "MAIN", "won"), settled_at: "2026-12-02T10:00:00+01:00" },
    ];
    expect(summarizeCoupons(rows)).toMatchObject({
      total: 1,
      settled: 1,
      won: 1,
      winRate: 100,
      netProfit: 5,
      financialRecordsMissing: 0,
    });
    expect(buildMonthlyCouponTrend(rows)).toEqual([]);
  });

  it("calculates net result and ROI from the actual return ledger", () => {
    expect(summarizeCoupons([
      coupon("1", "MEGA", "won", 5, 12, 12, 1),
      coupon("2", "MEGA", "lost", 5, 0, null, 0),
    ])).toMatchObject({
      grossWinnings: 12,
      lostStakes: 5,
      refunds: 0,
      totalReturned: 12,
      totalStaked: 10,
      netProfit: 2,
      roi: 20,
    });
  });

  it("separates actual winning payouts from void/cancel refunds in the net result", () => {
    expect(summarizeCoupons([
      coupon("won", "MEGA", "won", 5, 12.5, 12.5, 1),
      coupon("lost", "MEGA", "lost", 5, 0, null, 0),
      coupon("void", "MEGA", "void", 5, 5, 5, 1),
      coupon("cancelled", "MEGA", "cancelled", 5, 5, 5, 1),
    ])).toMatchObject({
      won: 1,
      lost: 1,
      void: 1,
      cancelled: 1,
      grossWinnings: 12.5,
      lostStakes: 5,
      refunds: 10,
      totalReturned: 22.5,
      totalStaked: 20,
      netProfit: 2.5,
      roi: 12.5,
      financialRecordsMissing: 0,
    });
  });

  it("rejects a negative return transaction instead of presenting it as positive winnings", () => {
    expect(getCouponLedgerFinancials({
      status: "won",
      stake: 5,
      potential_return: 20,
      recorded_return: -20,
      return_transaction_count: 1,
      recorded_stake: 5,
      stake_transaction_count: 1,
      source_class: "MODEL",
    })).toEqual({ payout: null, netProfit: null, complete: false });
    expect(summarizeCoupons([
      coupon("negative-return", "MAIN", "won", 5, 20, -20, 1),
    ])).toMatchObject({
      totalReturned: null,
      totalStaked: null,
      netProfit: null,
      roi: null,
      financialRecordsMissing: 1,
    });
  });

  it("rejects missing, duplicate or wrong-amount stake ledger entries", () => {
    const base = {
      status: "won",
      stake: 5,
      potential_return: 12,
      recorded_return: 12,
      return_transaction_count: 1,
      recorded_stake: 5,
      stake_transaction_count: 1,
      source_class: "MODEL",
    };
    expect(getCouponLedgerFinancials({ ...base, stake_transaction_count: 0 }))
      .toMatchObject({ complete: false, payout: null, netProfit: null });
    expect(getCouponLedgerFinancials({ ...base, stake_transaction_count: 2 }))
      .toMatchObject({ complete: false, payout: null, netProfit: null });
    expect(getCouponLedgerFinancials({ ...base, recorded_stake: 4.98 }))
      .toMatchObject({ complete: false, payout: null, netProfit: null });
    expect(getCouponLedgerFinancials({ ...base, recorded_return: 5 }))
      .toMatchObject({ complete: false, payout: null, netProfit: null });
    expect(getCouponLedgerFinancials({
      status: "cancelled", stake: 5, recorded_return: 4.5, return_transaction_count: 1,
      recorded_stake: 5, stake_transaction_count: 1, source_class: "MODEL",
    })).toMatchObject({ complete: false, payout: null, netProfit: null });
    expect(getCouponLedgerFinancials({
      status: "cancelled", stake: 5, recorded_return: 5.5, return_transaction_count: 1,
      recorded_stake: 5, stake_transaction_count: 1, source_class: "MODEL",
    })).toMatchObject({ complete: false, payout: null, netProfit: null });
    expect(getCouponLedgerFinancials({
      status: "cancelled", stake: 5, recorded_return: 5, return_transaction_count: 1,
      recorded_stake: 5, stake_transaction_count: 1, source_class: "MODEL",
    })).toEqual({ payout: 5, netProfit: 0, complete: true });
    expect(getCouponLedgerFinancials({
      status: "cancelled", stake: 0, recorded_return: 0, return_transaction_count: 0,
      recorded_stake: 0, stake_transaction_count: 0, source_class: "MODEL",
    })).toEqual({ payout: 0, netProfit: 0, complete: true });
    expect(getCouponLedgerFinancials({
      status: "cancelled", stake: 0, recorded_return: 0, return_transaction_count: 0,
      recorded_stake: 0, stake_transaction_count: 1, source_class: "MODEL",
    })).toMatchObject({ complete: false, payout: null, netProfit: null });
    expect(getCouponLedgerFinancials({
      status: "won", stake: 5, recorded_return: 4, return_transaction_count: 1,
      recorded_stake: 5, stake_transaction_count: 1, source_class: "MODEL",
    })).toMatchObject({ complete: false, payout: null, netProfit: null });
    expect(getCouponLedgerFinancials({
      status: "cancelled", stake: 5, recorded_return: 4.98, return_transaction_count: 1,
      recorded_stake: 5, stake_transaction_count: 1, source_class: "MODEL",
    })).toMatchObject({ complete: false, payout: null, netProfit: null });
  });

  it("uses the actual ledger return, not potential_return, for money already paid", () => {
    expect(summarizeCoupons([
      coupon("won", "MEGA", "won", 5, 10, 12.5, 1),
      coupon("lost", "MEGA", "lost", 5, 0, null, 0),
    ])).toMatchObject({
      grossWinnings: 12.5,
      lostStakes: 5,
      refunds: 0,
      totalReturned: 12.5,
      totalStaked: 10,
      netProfit: 2.5,
      roi: 25,
      financialRecordsMissing: 0,
    });
  });

  it("counts void and cancelled returns as refunds, not as winnings", () => {
    expect(summarizeCoupons([
      coupon("won", "TADZIA", "won", 5, 15, 12, 1),
      coupon("lost", "TADZIA", "lost", 5, 0, null, 0),
      coupon("void", "TADZIA", "void", 5, 5, 5, 1),
      coupon("cancelled", "TADZIA", "cancelled", 5, 5, 5, 1),
    ])).toMatchObject({
      grossWinnings: 12,
      refunds: 10,
      totalReturned: 22,
      totalStaked: 20,
      netProfit: 2,
      roi: 10,
      financialRecordsMissing: 0,
    });
  });

  it("marks the financial result incomplete when the ledger payout is missing", () => {
    expect(summarizeCoupons([
      coupon("won", "JACKPOT", "won", 5, 20, null, 0),
      coupon("lost", "JACKPOT", "lost", 5, 0, null, 0),
    ])).toMatchObject({
      grossWinnings: null,
      totalReturned: null,
      totalStaked: null,
      netProfit: null,
      roi: null,
      financialRecordsMissing: 1,
    });
  });

  it("does not include PAPER returns or stakes in official finance", () => {
    expect(summarizeCoupons([
      coupon("paper-win", "TEST", "won", 5, 50, 50, 1, "PAPER"),
      coupon("official-loss", "TEST", "lost", 5, 0, null, 0, "USER"),
    ])).toMatchObject({
      won: 1,
      lost: 1,
      grossWinnings: 0,
      refunds: 0,
      totalReturned: 0,
      totalStaked: 5,
      netProfit: -5,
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

  it("marks duplicate return transactions and a return on a lost coupon as incomplete", () => {
    expect(summarizeCoupons([
      coupon("duplicate-win", "MAIN", "won", 5, 15, 30, 2),
      coupon("paid-loss", "MAIN", "lost", 5, 0, 5, 1),
    ])).toMatchObject({
      totalReturned: null, totalStaked: null, netProfit: null, roi: null, financialRecordsMissing: 2,
    });
  });

  it("uses the actual ledger return, not potential_return, for a history-card payout", () => {
    expect(getCouponLedgerFinancials({
      status: "won", stake: 5, potential_return: 9, recorded_return: 12.5,
      return_transaction_count: 1, recorded_stake: 5, stake_transaction_count: 1,
      source_class: "MODEL",
    })).toEqual({ payout: 12.5, netProfit: 7.5, complete: true });
    expect(getCouponLedgerFinancials({
      status: "won", stake: 5, potential_return: 9, recorded_return: null,
      return_transaction_count: 0, recorded_stake: 5, stake_transaction_count: 1, source_class: "MODEL",
    })).toEqual({ payout: null, netProfit: null, complete: false });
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
      { ...coupon("4", "MAIN", "won"), created_at: "2026-12-01T12:00:00+01:00", settled_at: "2026-12-02T09:00:00+01:00" },
    ];
    expect(buildMonthlyCouponTrend(rows)).toMatchObject([
      { key: "2026-11", won: 1, lost: 1, settled: 2, winRate: 50 },
      { key: "2026-12", won: 1, lost: 0, settled: 1, winRate: 100 },
    ]);
  });

  it("does not assign a settled coupon to its creation month when settled_at is missing", () => {
    expect(buildMonthlyCouponTrend([
      { ...coupon("missing-settlement", "MAIN", "won"), created_at: "2026-12-01T12:00:00+01:00" },
    ])).toEqual([]);
  });

});