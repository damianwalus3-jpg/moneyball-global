import { describe, expect, it } from "vitest";
import {
  COUPON_HISTORY_START_UTC,
  getCouponHistoryCleanupPreview,
  isCouponInCleanHistory,
} from "./coupon-history-policy";

describe("clean coupon history from 17 December 2026 Brussels midnight", () => {
  it("uses the correct UTC instant for CET midnight", () => {
    expect(COUPON_HISTORY_START_UTC).toBe("2026-12-16T23:00:00.000Z");
    expect(isCouponInCleanHistory({ created_at: "2026-12-16T23:00:00.000Z", coupon_type: "MAIN" })).toBe(true);
    expect(isCouponInCleanHistory({ created_at: "2026-12-16T22:59:59.999Z", coupon_type: "MAIN" })).toBe(false);
  });

  it("keeps only MAIN, MEGA, JACKPOT and TEST from the start date", () => {
    for (const coupon_type of ["MAIN", "MEGA", "JACKPOT", "TADZIA", "TEST"]) {
      expect(isCouponInCleanHistory({ created_at: "2026-12-17T00:00:00+01:00", coupon_type })).toBe(true);
    }
    for (const coupon_type of ["EXTRA", "OTHER", "legacy", ""]) {
      expect(isCouponInCleanHistory({ created_at: "2026-12-17T12:00:00+01:00", coupon_type })).toBe(false);
    }
  });

  it("previews overlapping deletion reasons without double-counting rows", () => {
    const rows = [
      { created_at: "2026-12-17T12:00:00+01:00", coupon_type: "TADZIA" },
      { created_at: "2026-12-16T22:00:00.000Z", coupon_type: "MAIN" },
      { created_at: "2026-12-17T10:00:00.000Z", coupon_type: "EXTRA" },
      { created_at: "2026-12-17T11:00:00.000Z", coupon_type: "legacy" },
      { created_at: "2026-12-15T10:00:00.000Z", coupon_type: "EXTRA" },
      { created_at: "2026-12-18T10:00:00.000Z", coupon_type: "MEGA" },
    ];
    expect(getCouponHistoryCleanupPreview(rows)).toEqual({
      total: 4,
      beforeStart: 2,
      extra: 2,
      other: 1,
      tadzia: 1,
    });
  });
});
