import { describe, expect, it } from "vitest";
import { filterCouponsByBrusselsDay, getBrusselsYesterdayKey } from "./coupon-date-filter";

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
});


describe("coupon navigation search", () => {
  it("accepts each supported type and all-history date filter", async () => {
    const { normalizeCouponNavigationSearch } = await import("./coupon-date-filter");
    for (const couponType of ["MAIN", "MEGA", "EXTRA", "JACKPOT", "TEST", "OTHER"]) {
      expect(normalizeCouponNavigationSearch({ couponType, couponDate: "all" })).toEqual({
        couponType,
        couponDate: "all",
      });
    }
  });

  it("keeps normal Kupony defaults when no navigation filters are supplied", async () => {
    const { normalizeCouponNavigationSearch } = await import("./coupon-date-filter");
    expect(normalizeCouponNavigationSearch({})).toEqual({ couponType: "ALL", couponDate: "yesterday" });
  });

  it("rejects unknown types and dates and normalizes case and whitespace", async () => {
    const { normalizeCouponNavigationSearch } = await import("./coupon-date-filter");
    expect(normalizeCouponNavigationSearch({ couponType: "DROP TABLE", couponDate: "future" })).toEqual({ couponType: "ALL", couponDate: "yesterday" });
    expect(normalizeCouponNavigationSearch({ couponType: " mega ", couponDate: "today" })).toEqual({ couponType: "MEGA", couponDate: "today" });
  });
});
