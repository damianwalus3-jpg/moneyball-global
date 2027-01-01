import { describe, expect, it } from "vitest";
import { filterCouponsByBrusselsDay, getBrusselsTomorrowKey, getCouponEffectiveBrusselsDay, getBrusselsYesterdayKey, getTodayEuropeanAutomaticCoupons, isHiddenCancelledEuropeanAutomaticCoupon, normalizeCouponNavigationSearch } from "./coupon-date-filter";

describe("coupon Brussels date filter", () => {
  const now = new Date("2026-12-18T05:30:00.000Z"); // 06:30 in Belgium.
  const coupons = [
    { id: "yesterday-late", created_at: "2026-12-17T22:30:00.000Z" },
    { id: "today-early", created_at: "2026-12-17T23:30:00.000Z" },
    { id: "older", created_at: "2026-12-16T12:00:00.000Z" },
  ];

  it("calculates yesterday as a Brussels calendar day", () => {
    expect(getBrusselsYesterdayKey(now)).toBe("2026-12-17");
  });

  it("includes only coupons created yesterday in Brussels, including near-midnight UTC boundaries", () => {
    expect(filterCouponsByBrusselsDay(coupons, "yesterday", now).map((coupon) => coupon.id))
      .toEqual(["yesterday-late"]);
  });

  it("includes only coupons created today in Brussels", () => {
    expect(filterCouponsByBrusselsDay(coupons, "today", now).map((coupon) => coupon.id))
      .toEqual(["today-early"]);
  });

  it("preserves the full coupon history when all dates are selected", () => {
    expect(filterCouponsByBrusselsDay(coupons, "all", now)).toEqual(coupons);
  });

  it("handles the spring daylight-saving transition without skipping the previous calendar day", () => {
    expect(getBrusselsYesterdayKey(new Date("2026-03-29T00:30:00.000Z"))).toBe("2026-03-28");
  });

  it("uses target-date metadata instead of creation time for tomorrow coupons", () => {
    const scheduled = [
      { id: "tomorrow-coupon", created_at: "2026-12-28T19:00:00.000Z", notes: "AUTO_V1 | COUPON_TARGET_DATE_V1:2026-12-29" },
      { id: "ordinary-today", created_at: "2026-12-28T19:00:00.000Z", notes: null },
    ];
    const beforeMidnight = new Date("2026-12-28T20:00:00.000Z");
    expect(getCouponEffectiveBrusselsDay(scheduled[0]!)).toBe("2026-12-29");
    expect(filterCouponsByBrusselsDay(scheduled, "today", beforeMidnight).map(row => row.id))
      .toEqual(["ordinary-today"]);
    expect(getBrusselsTomorrowKey(beforeMidnight)).toBe("2026-12-29");
    expect(filterCouponsByBrusselsDay(scheduled, "yesterday", beforeMidnight)).toEqual([]);
  });

  it("automatically moves a target-day coupon into today's filter after Brussels midnight", () => {
    const scheduled = { id: "tomorrow-coupon", created_at: "2026-12-28T19:00:00.000Z", notes: "COUPON_TARGET_DATE_V1:2026-12-29" };
    const afterMidnight = new Date("2026-12-29T00:05:00.000Z");
    expect(getCouponEffectiveBrusselsDay(scheduled)).toBe("2026-12-29");
    expect(filterCouponsByBrusselsDay([scheduled], "today", afterMidnight).map(row => row.id))
      .toEqual(["tomorrow-coupon"]);
    expect(filterCouponsByBrusselsDay([scheduled], "yesterday", afterMidnight)).toEqual([]);
    expect(getBrusselsTomorrowKey(afterMidnight)).toBe("2026-12-30");
  });
});


describe("coupon navigation search", () => {
  it("accepts each supported type and all-history date filter", () => {
    for (const couponType of ["MAIN", "MEGA", "EXTRA", "JACKPOT", "TADZIA", "TEST", "OTHER"]) {
      expect(normalizeCouponNavigationSearch({ couponType, couponDate: "all" })).toEqual({ couponType, couponDate: "all" });
    }
  });

  it("keeps normal Kupony defaults when no navigation filters are supplied", () => {
    expect(normalizeCouponNavigationSearch({})).toEqual({ couponType: "ALL", couponDate: "today" });
  });

  it("rejects unknown types and dates and normalizes case and whitespace", () => {
    expect(normalizeCouponNavigationSearch({ couponType: "DROP TABLE", couponDate: "future" })).toEqual({ couponType: "ALL", couponDate: "today" });
    expect(normalizeCouponNavigationSearch({ couponType: " mega ", couponDate: "today" })).toEqual({ couponType: "MEGA", couponDate: "today" });
  });
});


describe("today's automatic EUROPA coupon cancellation selection", () => {
  const now = new Date("2027-01-01T01:45:00.000Z"); // 02:45 in Belgium.
  const coupons = [
    { id: "today-main", name: "MONEYBALL AUTO MAIN #1", status: "in_play", created_at: "2027-01-01T01:42:46.000Z", notes: null },
    { id: "today-mega", name: "MONEYBALL AUTO MEGA #1", status: "pending", created_at: "2027-01-01T01:40:00.000Z", notes: "AUTO_V1" },
    { id: "settled", name: "MONEYBALL AUTO MAIN #2", status: "won", created_at: "2027-01-01T01:40:00.000Z", notes: null },
    { id: "yesterday", name: "MONEYBALL AUTO MAIN #3", status: "pending", created_at: "2026-12-31T22:30:00.000Z", notes: null },
    { id: "tomorrow", name: "MONEYBALL AUTO MAIN #4", status: "pending", created_at: "2027-01-01T01:40:00.000Z", notes: "COUPON_TARGET_DATE_V1:2027-01-02" },
    { id: "global", name: "MONEYBALL AUTO GLOBAL MAIN #1", status: "pending", created_at: "2027-01-01T01:40:00.000Z", notes: "GLOBAL_COUPON_SCOPE_V1" },
    { id: "manual", name: "My manual coupon", status: "pending", created_at: "2027-01-01T01:40:00.000Z", notes: null },
  ];

  it("selects only today's active automatic EUROPA coupons", () => {
    expect(getTodayEuropeanAutomaticCoupons(coupons, now).map((coupon) => coupon.id))
      .toEqual(["today-main", "today-mega"]);
  });

  it("does not include target-day coupons whose effective Brussels day is tomorrow", () => {
    expect(getTodayEuropeanAutomaticCoupons(coupons, new Date("2027-01-01T22:30:00.000Z")).map((coupon) => coupon.id))
      .toEqual(["today-main", "today-mega"]);
  });

  it("hides cancelled automatic EUROPA coupons but preserves manual and GLOBAL history", () => {
    expect(isHiddenCancelledEuropeanAutomaticCoupon({
      name: "MONEYBALL AUTO MEGA #2", status: "cancelled",
      created_at: "2027-01-01T01:42:49.000Z", notes: null,
    })).toBe(true);
    expect(isHiddenCancelledEuropeanAutomaticCoupon({
      name: "MONEYBALL AUTO GLOBAL MAIN #1", status: "cancelled",
      created_at: "2027-01-01T01:42:49.000Z", notes: "GLOBAL_COUPON_SCOPE_V1",
    })).toBe(false);
    expect(isHiddenCancelledEuropeanAutomaticCoupon({
      name: "My manual coupon", status: "cancelled",
      created_at: "2027-01-01T01:42:49.000Z", notes: null,
    })).toBe(false);
    expect(isHiddenCancelledEuropeanAutomaticCoupon({
      name: "MONEYBALL AUTO MAIN #1", status: "pending",
      created_at: "2027-01-01T01:42:49.000Z", notes: null,
    })).toBe(false);
  });
});
