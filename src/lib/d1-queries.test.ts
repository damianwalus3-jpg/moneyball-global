import { describe, expect, it } from "vitest";
import {
  latestScanRunQuery,
  d1CouponPageDataQuery,
  d1LatestScanRunQuery,
} from "./queries";
import { couponPageDataQuery } from "./legacy-queries";

describe("parallel D1 coupon query cache", () => {
  it("uses isolated keys and avoids mixing D1 responses with Supabase cache entries", () => {
    expect(d1CouponPageDataQuery().queryKey).toEqual(["d1-coupon-page-data"]);
    expect(d1LatestScanRunQuery().queryKey).toEqual(["d1-latest-scan-run"]);
    expect(d1CouponPageDataQuery().queryKey).not.toEqual(couponPageDataQuery().queryKey);
    expect(d1LatestScanRunQuery().queryKey).not.toEqual(latestScanRunQuery().queryKey);
  });

  it("isolates date-scoped coupon pages while preserving the all-history key", () => {
    expect(d1CouponPageDataQuery("2027-01-02").queryKey)
      .toEqual(["d1-coupon-page-data", "2027-01-02", "no-extra-day"]);
    expect(d1CouponPageDataQuery("2027-01-02", "2027-01-01").queryKey)
      .toEqual(["d1-coupon-page-data", "2027-01-02", "2027-01-01"]);
    expect(d1CouponPageDataQuery("2027-01-02", undefined, "2026-12-17").queryKey)
      .toEqual(["d1-coupon-page-data", "2027-01-02", "2026-12-17"]);
    expect(d1CouponPageDataQuery().queryKey).toEqual(["d1-coupon-page-data"]);
  });

  it("keeps bounded refresh intervals and never polls hidden tabs", () => {
    const page = d1CouponPageDataQuery();
    const scan = d1LatestScanRunQuery();
    for (const query of [page, scan]) {
      expect(query.retry).toBe(false);
      expect(query.staleTime).toBe(120_000);
      expect(query.gcTime).toBe(900_000);
      expect(query.refetchInterval).toBe(300_000);
      expect(query.refetchIntervalInBackground).toBe(false);
      expect(query.refetchOnWindowFocus).toBe(false);
    }
  });
});
