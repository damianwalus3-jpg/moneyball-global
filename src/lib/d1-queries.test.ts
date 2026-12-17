import { describe, expect, it } from "vitest";
import {
  couponPageDataQuery,
  latestScanRunQuery,
  d1CouponPageDataQuery,
  d1LatestScanRunQuery,
  trackerDashboardQuery,
  dashboardSummaryQuery,
  dashboardSelectedPicksQuery,
} from "./queries";

describe("parallel D1 coupon query cache", () => {
  it("uses isolated keys and avoids mixing D1 responses with Supabase cache entries", () => {
    expect(d1CouponPageDataQuery().queryKey).toEqual(["d1-coupon-page-data"]);
    expect(d1LatestScanRunQuery().queryKey).toEqual(["d1-latest-scan-run"]);
    expect(d1CouponPageDataQuery().queryKey).not.toEqual(couponPageDataQuery().queryKey);
    expect(d1LatestScanRunQuery().queryKey).not.toEqual(latestScanRunQuery().queryKey);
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


describe("D1 Tracker dashboard query", () => {
  it("shares one authenticated D1 request while exposing summary and picks projections", () => {
    const source = trackerDashboardQuery();
    expect(source.queryKey).toEqual(["d1-tracker-dashboard"]);
    expect(dashboardSummaryQuery().queryKey).toEqual(source.queryKey);
    expect(dashboardSelectedPicksQuery().queryKey).toEqual(source.queryKey);
    expect(dashboardSummaryQuery().queryFn).toBe(source.queryFn);
    expect(dashboardSelectedPicksQuery().queryFn).toBe(source.queryFn);
  });

  it("uses the established foreground-only refresh policy", () => {
    const query = trackerDashboardQuery();
    expect(query.retry).toBe(false);
    expect(query.refetchInterval).toBe(120_000);
    expect(query.refetchIntervalInBackground).toBe(false);
    expect(query.refetchOnWindowFocus).toBe(false);
  });
});
