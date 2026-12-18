export interface D1HistoryCursor {
  created_at: string;
  id: string;
}

export interface D1HistoryPage {
  predictions: Array<Record<string, unknown>>;
  next_cursor: D1HistoryCursor | null;
}

function compareDescending(left: string, right: string): number {
  // Match SQLite's default BINARY text collation used by ORDER BY ... DESC.
  return left === right ? 0 : left > right ? -1 : 1;
}

function compareNewest(left: Record<string, unknown>, right: Record<string, unknown>): number {
  const byDate = compareDescending(String(left["created_at"] ?? ""), String(right["created_at"] ?? ""));
  return byDate || compareDescending(String(left["id"] ?? ""), String(right["id"] ?? ""));
}

/**
 * Merge the three independent owner-scoped prediction stores into one stable
 * newest-first page. Fetching up to three page sizes per store lets de-duplication
 * safely absorb rows mirrored between stores without prematurely ending paging.
 */
export function buildD1HistoryPage(
  sources: Array<Array<Record<string, unknown>>>,
  pageSize: number,
): D1HistoryPage {
  const byId = new Map<string, Record<string, unknown>>();
  for (const source of sources) {
    for (const row of source) {
      const id = String(row["id"] ?? "");
      if (!id) continue;
      const previous = byId.get(id);
      if (!previous || compareNewest(row, previous) < 0) byId.set(id, row);
    }
  }

  const ordered = [...byId.values()].sort(compareNewest);
  const hasMore = ordered.length > pageSize;
  const predictions = ordered.slice(0, pageSize);
  const last = predictions[predictions.length - 1];
  return {
    predictions,
    next_cursor: hasMore && last
      ? { created_at: String(last["created_at"] ?? ""), id: String(last["id"] ?? "") }
      : null,
  };
}


/** Marks whether each accepted prediction has ever been included in a coupon. */
export function attachCouponMembership(
  predictions: readonly Record<string, unknown>[],
  includedPredictionIds: ReadonlySet<string>,
): Array<Record<string, unknown>> {
  return predictions.map((row) => ({
    ...row,
    included_in_coupon: includedPredictionIds.has(String(row["id"] ?? "")),
  }));
}
