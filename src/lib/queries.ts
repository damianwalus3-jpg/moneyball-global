import { infiniteQueryOptions, queryOptions, useMutation, useQueryClient, useSuspenseQuery, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { fetchAll, fetchCouponPageData, fetchMatchPageData, fetchMatchesByIds, fetchCouponLegsByPredictionIds, fetchHistoryPage, fetchStatisticsPageData } from "./db";
import type { HistoryPageCursor, ResultsPageCursor } from "./db";
import { fetchD1CouponPageData, fetchD1LatestScanRun, fetchD1MatchPage, fetchD1Statistics, fetchD1ResultsPage, fetchD1Bankroll, fetchD1CouponFinanceSummary, fetchD1DashboardSelectedPicks, fetchD1DashboardSummary, fetchD1TrackerCategories, fetchD1TrackerCategorySummary, fetchD1JackpotEntries, fetchD1Coupons } from "./d1-api";
import type { TableName, TableRows } from "./types";

/** Live pages refresh on the established 15-minute cadence; never poll while hidden. */
export const LIVE_REFRESH = {
  staleTime: 60_000,
  gcTime: 900_000,
  refetchInterval: 15 * 60_000,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: false,
} as const;

/** Cache data between page visits and avoid frequent full payload downloads. */
export const TABLE_REFRESH = {
  staleTime: 180_000,
  gcTime: 900_000,
  refetchInterval: 5 * 60_000,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: false,
} as const;

type TableRefreshPolicy = {
  staleTime: number;
  gcTime: number;
  refetchInterval: number;
  refetchIntervalInBackground: boolean;
  refetchOnWindowFocus: boolean;
};

const TABLE_REFRESH_BY_NAME: Partial<Record<TableName, TableRefreshPolicy>> = {
  // Fixtures are expensive to refresh and the user requires a 15-minute cadence.
  // Dashboard summaries remain on LIVE_REFRESH and are intentionally separate.
  matches: {
    ...TABLE_REFRESH,
    staleTime: 3 * 60_000,
    refetchInterval: 15 * 60_000,
  },
  // Results should settle promptly without polling every full table every 30 seconds.
  match_results: {
    ...TABLE_REFRESH,
    staleTime: 2 * 60_000,
    refetchInterval: 15 * 60_000,
  },
  coupons: {
    ...TABLE_REFRESH,
    staleTime: 2 * 60_000,
    refetchInterval: 15 * 60_000,
  },
  coupon_legs: {
    ...TABLE_REFRESH,
    staleTime: 2 * 60_000,
    refetchInterval: 15 * 60_000,
  },
};

export function tableQuery<K extends TableName>(table: K) {
  const refresh = TABLE_REFRESH_BY_NAME[table]
    ?? (table === "predictions"
      ? { ...TABLE_REFRESH, staleTime: 120_000, refetchInterval: false as const }
      : { ...TABLE_REFRESH, staleTime: 120_000, refetchInterval: false as const });
  return queryOptions({
    queryKey: ["table", table] as const,
    queryFn: () => fetchAll(table),
    ...refresh,
  });
}

export function predictionCouponLegsQuery(predictionIds: string[]) {
  const ids = [...new Set(predictionIds.filter(Boolean))].sort();
  return queryOptions({
    queryKey: ["prediction-coupon-legs", ids] as const,
    queryFn: () => fetchCouponLegsByPredictionIds(ids),
    enabled: ids.length > 0,
    staleTime: 60_000,
    gcTime: 600_000,
    refetchInterval: false,
  });
}

export function predictionMatchesQuery(matchIds: string[]) {
  const ids = [...new Set(matchIds.filter(Boolean))].sort();
  return queryOptions({
    queryKey: ["prediction-matches", ids] as const,
    queryFn: () => fetchMatchesByIds(ids),
    enabled: ids.length > 0,
    staleTime: 120_000,
    gcTime: 600_000,
    refetchInterval: false,
  });
}

export function statisticsPageDataQuery() {
  return queryOptions({
    queryKey: ["statistics-page-data"] as const,
    queryFn: fetchStatisticsPageData,
    retry: false,
    staleTime: 60_000,
    gcTime: 600_000,
    refetchInterval: false,
  });
}

export function useStatisticsPageData() {
  return useSuspenseQuery(statisticsPageDataQuery()).data;
}

export function historyPagesQuery(filters: {
  tab: "todo" | "done";
  search: string;
}) {
  return infiniteQueryOptions({
    queryKey: ["history-pages", filters.tab, filters.search] as const,
    queryFn: ({ pageParam }) => fetchHistoryPage({
      tab: filters.tab,
      search: filters.search,
      cursor: pageParam,
    }),
    initialPageParam: null as HistoryPageCursor | null,
    getNextPageParam: (lastPage) => lastPage.has_more ? lastPage.next_cursor ?? undefined : undefined,
    staleTime: 5 * 60_000,
    gcTime: 600_000,
    refetchInterval: (query) => (query.state.data?.pages.length ?? 0) > 1 ? false : 10 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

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
    initialPageParam: null as ResultsPageCursor | null,
    getNextPageParam: (lastPage) => lastPage.has_more ? lastPage.next_cursor ?? undefined : undefined,
    staleTime: 2 * 60_000,
    gcTime: 600_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
  });
}

export function matchPageDataQuery() {
  return queryOptions({
    queryKey: ["match-page-data"] as const,
    queryFn: fetchMatchPageData,
    retry: false,
    staleTime: 5 * 60_000,
    gcTime: 900_000,
    refetchInterval: 15 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
}

export function couponPageDataQuery() {
  return queryOptions({
    queryKey: ["coupon-page-data"] as const,
    queryFn: fetchCouponPageData,
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 900_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
}

export function latestScanRunQuery() {
  return queryOptions({
    queryKey: ["latest-scan-run"] as const,
    queryFn: fetchD1LatestScanRun,
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 900_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
}


/**
 * Parallel D1-backed queries use separate cache identities from Supabase.
 * They are intentionally not consumed by the live page until D1 owner
 * activation, full import and mobile end-to-end checks are complete.
 */
export function d1CouponPageDataQuery() {
  return queryOptions({
    queryKey: ["d1-coupon-page-data"] as const,
    queryFn: fetchD1CouponPageData,
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 900_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
}

export function d1LatestScanRunQuery() {
  return queryOptions({
    queryKey: ["d1-latest-scan-run"] as const,
    queryFn: fetchD1LatestScanRun,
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

export function useTable<K extends TableName>(table: K): TableRows[K][] {
  return useSuspenseQuery(tableQuery(table)).data as TableRows[K][];
}

export function ensureTables(qc: QueryClient, tables: TableName[]) {
  return Promise.all(tables.map((t) => qc.ensureQueryData(tableQuery(t))));
}

/** Mutation that toasts errors in Polish and refreshes all table data on success. */
export function useAction<TArgs, TResult = unknown>(
  fn: (args: TArgs) => Promise<TResult>,
  opts: { success?: string | ((r: TResult) => string); onDone?: (r: TResult) => void } = {},
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (r) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ["table"] }), qc.invalidateQueries({ queryKey: ["prediction-coupon-legs"] }), qc.resetQueries({ queryKey: ["prediction-pages"] }), qc.invalidateQueries({ queryKey: ["dashboard-summary"] }), qc.invalidateQueries({ queryKey: ["coupon-page-data"] }), qc.invalidateQueries({ queryKey: ["match-page-data"] }), qc.resetQueries({ queryKey: ["results-pages"] }), qc.resetQueries({ queryKey: ["history-pages"] }), qc.invalidateQueries({ queryKey: ["match-predictions"] }), qc.invalidateQueries({ queryKey: ["match-settlement-context"] }), qc.invalidateQueries({ queryKey: ["statistics-page-data"] }), qc.invalidateQueries({ queryKey: ["jackpot-entries"] }), qc.invalidateQueries({ queryKey: ["tracker-categories"] }), qc.invalidateQueries({ queryKey: ["tracker-category-summary"] }), qc.invalidateQueries({ queryKey: ["tracker-unclassified"] }), qc.invalidateQueries({ queryKey: ["tracker-source-audit"] }), qc.invalidateQueries({ queryKey: ["d1-coupons"] }), qc.invalidateQueries({ queryKey: ["live-d1-match-page"] }), qc.invalidateQueries({ queryKey: ["d1-latest-scan-run"] }), qc.invalidateQueries({ queryKey: ["d1-dashboard"] }), qc.invalidateQueries({ queryKey: ["d1-dashboard-coupons"] }), qc.invalidateQueries({ queryKey: ["d1-coupon-page-data"] }), qc.invalidateQueries({ queryKey: ["live-d1-statistics"] })]);
      const msg = typeof opts.success === "function" ? opts.success(r) : opts.success;
      if (msg) toast.success(msg);
      opts.onDone?.(r);
    },
    onError: async (e: Error) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ["table"] }), qc.resetQueries({ queryKey: ["prediction-pages"] }), qc.invalidateQueries({ queryKey: ["coupon-page-data"] }), qc.resetQueries({ queryKey: ["results-pages"] }), qc.resetQueries({ queryKey: ["history-pages"] }), qc.invalidateQueries({ queryKey: ["match-predictions"] }), qc.invalidateQueries({ queryKey: ["match-settlement-context"] }), qc.invalidateQueries({ queryKey: ["statistics-page-data"] }), qc.invalidateQueries({ queryKey: ["live-d1-match-page"] }), qc.invalidateQueries({ queryKey: ["d1-latest-scan-run"] }), qc.invalidateQueries({ queryKey: ["d1-dashboard"] }), qc.invalidateQueries({ queryKey: ["d1-dashboard-coupons"] }), qc.invalidateQueries({ queryKey: ["d1-coupon-page-data"] }), qc.invalidateQueries({ queryKey: ["live-d1-statistics"] })]);
      toast.error(e.message);
    },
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

export function liveD1MatchPageQuery() {
  return queryOptions({
    queryKey: ["live-d1-match-page"] as const,
    queryFn: fetchD1MatchPage,
    retry: false,
    staleTime: 60_000,
    gcTime: 600_000,
    // Preserve the established 15-minute fixture cadence; the result join rides on this same request.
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

/** Owner-scoped coupon list used by the Tracker; read from D1, not the legacy Supabase table query. */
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
