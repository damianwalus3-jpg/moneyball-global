export type PredictionShard = "predictions_a" | "predictions_b";

export interface PredictionHistoryRow {
  id: string;
  created_at: string;
}

export interface MergedPredictionPage<T extends PredictionHistoryRow> {
  rows: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

/**
 * Must remain in sync with SHARD_UUID_HEX in scripts/export_supabase_to_d1.py.
 * Even leading UUID nibbles go to shard A; odd nibbles go to shard B.
 */
export function predictionShardForUuid(id: string): PredictionShard {
  const compact = id.toLowerCase().replace(/-/g, "");
  if (!/^[0-9a-f]{32}$/.test(compact)) {
    throw new Error("Invalid UUID supplied for prediction sharding.");
  }

  const nibble = Number.parseInt(compact[0]!, 16);
  return nibble % 2 === 0 ? "predictions_a" : "predictions_b";
}

/**
 * Merge the per-database top pages, de-duplicate by UUID and apply one
 * consistent descending (created_at, id) cursor to the combined history.
 */
export function mergePredictionPages<T extends PredictionHistoryRow>(
  groups: ReadonlyArray<ReadonlyArray<T>>,
  limit: number,
): MergedPredictionPage<T> {
  const unique = new Map<string, T>();
  for (const group of groups) {
    for (const row of group) unique.set(row.id, row);
  }

  const merged = [...unique.values()].sort((left, right) => {
    const byDate = right.created_at.localeCompare(left.created_at);
    return byDate || right.id.localeCompare(left.id);
  });

  const rows = merged.slice(0, limit);
  const hasMore = merged.length > limit;
  const last = rows.length > 0 ? rows[rows.length - 1] : undefined;
  const nextCursor = hasMore && last
    ? last.created_at + "|" + last.id
    : null;

  return { rows, nextCursor, hasMore };
}
