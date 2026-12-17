export type D1MatchPredictionRow = Record<string, unknown>;

/**
 * Merge duplicate market selections from the main and prediction-shard databases.
 * Stores are queried independently, so their result arrays are not globally
 * ordered. Sort before deduplication or an older main-database row can hide a
 * newer prediction stored in shard A/B.
 */
export function latestD1MatchPredictions(rows: D1MatchPredictionRow[]): D1MatchPredictionRow[] {
  const ordered = [...rows].sort((left, right) => {
    const leftTime = Date.parse(String(left["created_at"] ?? ""));
    const rightTime = Date.parse(String(right["created_at"] ?? ""));
    const safeLeft = Number.isFinite(leftTime) ? leftTime : Number.NEGATIVE_INFINITY;
    const safeRight = Number.isFinite(rightTime) ? rightTime : Number.NEGATIVE_INFINITY;
    return safeRight - safeLeft ||
      String(right["id"] ?? "").localeCompare(String(left["id"] ?? ""));
  });

  const seen = new Set<string>();
  return ordered.filter((row) => {
    const key = String(row["match_id"] ?? "") + "|" +
      String(row["market"] ?? "") + "|" + String(row["selection"] ?? "—");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
