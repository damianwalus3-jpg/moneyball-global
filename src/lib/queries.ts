import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import {
  fetchD1CouponPageData,
  fetchD1EuropeanArchiveStatus,
  fetchD1LatestScanRun,
  fetchD1MatchPage,
  fetchD1Statistics,
  fetchD1ResultsPage,
  fetchD1Bankroll,
  fetchD1CouponFinanceSummary,
  fetchD1DashboardSelectedPicks,
  fetchD1DashboardSummary,
  fetchD1TrackerCategories,
  fetchD1TrackerCategorySummary,
  fetchD1JackpotEntries,
  fetchD1Coupons,
  type D1ResultsPageCursor,
} from "./d1-api";

/** Live D1 pages refresh on the established 15-minute cadence; do not poll hidden tabs. */
export const LIVE_REFRESH = {
  staleTime: 60_000,
  gcTime: 900_000,
  refetchInterval: 15 * 60_000,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: false,
} as const;

export function resultsPagesQuery(filters: {
  filter: "all" | "final" | "rejected" | "jackpot";
  search: string;
}) {
  return infiniteQueryOptions({
    queryKey: ["results-pages", filters.filter, filters.search] as const,
    queryFn: ({ pageParam }) => fetchD1ResultsPage({
      filter: filters.filter,
      search: filters.search,
      cursor: pageParam,
    }),
    initialPageParam: null as D1ResultsPageCursor | null,
    getNextPageParam: (lastPage) => lastPage.has_more ? lastPage.next_cursor ?? undefined : undefined,
    staleTime: 2 * 60_000,
    gcTime: 600_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
  });
}

export function latestScanRunQuery() {
  return queryOptions({
    queryKey: ["latest-scan-run"] as const,
    queryFn: () => fetchD1LatestScanRun(),
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 900_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
}

export function europeanArchiveStatusQuery() {
  return queryOptions({
    queryKey: ["european-archive-status"] as const,
    queryFn: fetchD1EuropeanArchiveStatus,
    retry: false,
    staleTime: 60_000,
    gcTime: 900_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}

export function d1CouponPageDataQuery(
  targetDate?: string,
  historyDate?: string,
  historyFrom?: string,
) {
  return queryOptions({
    queryKey: targetDate
      ? ["d1-coupon-page-data", targetDate, historyDate ?? historyFrom ?? "no-extra-day"] as const
      : ["d1-coupon-page-data"] as const,
    queryFn: () => fetchD1CouponPageData(targetDate, historyDate, historyFrom),
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 900_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
}

export function d1LatestScanRunQuery(date?: string, scope?: "europe"|"europe_tomorrow"|"global") {
  return queryOptions({
    queryKey: date || scope
      ? ["d1-latest-scan-run", date ?? "latest", scope ?? "all"] as const
      : ["d1-latest-scan-run"] as const,
    queryFn: () => fetchD1LatestScanRun(date, scope),
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 900_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
}

export function trackerCategoriesQuery() {
  return queryOptions({
    queryKey: ["tracker-categories"] as const,
    queryFn: fetchD1TrackerCategories,
    retry: false,
    staleTime: 10 * 60_000,
    gcTime: 600_000,
    refetchInterval: false,
  });
}

export function jackpotEntriesQuery() {
  return queryOptions({
    queryKey: ["jackpot-entries"] as const,
    queryFn: fetchD1JackpotEntries,
    retry: false,
    staleTime: 30_000,
    gcTime: 600_000,
    refetchInterval: false,
  });
}

export function trackerCategorySummaryQuery() {
  return queryOptions({
    queryKey: ["tracker-category-summary"] as const,
    queryFn: fetchD1TrackerCategorySummary,
    retry: false,
    staleTime: 60_000,
    gcTime: 600_000,
    refetchInterval: false,
  });
}

export function couponFinanceQuery() {
  return queryOptions({
    queryKey: ["coupon-finance-summary"] as const,
    queryFn: fetchD1CouponFinanceSummary,
    retry: false,
    staleTime: 60_000,
    gcTime: 900_000,
    refetchInterval: 15 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
}

export function dashboardSummaryQuery() {
  return queryOptions({
    queryKey: ["dashboard-summary"] as const,
    queryFn: fetchD1DashboardSummary,
    retry: false,
    ...LIVE_REFRESH,
  });
}

export function dashboardSelectedPicksQuery() {
  return queryOptions({
    queryKey: ["dashboard-selected-picks"] as const,
    queryFn: fetchD1DashboardSelectedPicks,
    retry: false,
    ...LIVE_REFRESH,
  });
}

/** Production pages read the authenticated Cloudflare D1 owner dataset. */
export function bankrollPageQuery() {
  return queryOptions({
    queryKey: ["d1-bankroll"] as const,
    queryFn: fetchD1Bankroll,
    staleTime: 20_000,
    gcTime: 600_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
}

export function liveD1MatchPageQuery(date?: string, scope?: "europe"|"europe_tomorrow"|"global") {
  return queryOptions({
    queryKey: date ? ["live-d1-match-page", date, scope ?? "all"] as const : ["live-d1-match-page"] as const,
    queryFn: () => fetchD1MatchPage(date, scope),
    retry: false,
    staleTime: 60_000,
    gcTime: 600_000,
    refetchInterval: 15 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}

export function liveD1StatisticsQuery() {
  return queryOptions({
    queryKey: ["live-d1-statistics"] as const,
    queryFn: fetchD1Statistics,
    retry: false,
    staleTime: 60_000,
    gcTime: 600_000,
    refetchInterval: 15 * 60_000,
    refetchIntervalInBackground: false,
  });
}

export function d1CouponsQuery() {
  return queryOptions({
    queryKey: ["d1-coupons"] as const,
    queryFn: fetchD1Coupons,
    retry: false,
    staleTime: 30_000,
    gcTime: 600_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
}
