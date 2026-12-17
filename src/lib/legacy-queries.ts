import {
  infiniteQueryOptions,
  queryOptions,
  useSuspenseQuery,
  type QueryClient,
} from "@tanstack/react-query";
import {
  fetchAll,
  fetchCouponPageData,
  fetchMatchPageData,
  fetchMatchesByIds,
  fetchCouponLegsByPredictionIds,
  fetchHistoryPage,
  fetchStatisticsPageData,
} from "./db";
import type { HistoryPageCursor } from "./db";
import type { TableName, TableRows } from "./types";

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
  matches: {
    ...TABLE_REFRESH,
    staleTime: 3 * 60_000,
    refetchInterval: 15 * 60_000,
  },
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
    ?? { ...TABLE_REFRESH, staleTime: 120_000, refetchInterval: false as const };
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

export function useTable<K extends TableName>(table: K): TableRows[K][] {
  return useSuspenseQuery(tableQuery(table)).data as TableRows[K][];
}

export function ensureTables(qc: QueryClient, tables: TableName[]) {
  return Promise.all(tables.map((table) => qc.ensureQueryData(tableQuery(table))));
}
