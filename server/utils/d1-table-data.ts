export interface D1TablePageResult {
  rows: Record<string, unknown>[];
  has_more: boolean;
  next_cursor: string | null;
}

const BOOLEAN_COLUMNS = new Set([
  "verified",
  "is_system",
  "is_active",
  "include_in_official_finance",
]);

export function mergeD1TablePages(
  pages: Record<string, unknown>[][],
  limit: number,
): D1TablePageResult {
  const unique = new Map<string, Record<string, unknown>>();
  for (const page of pages) {
    for (const row of page) {
      const id = row["id"];
      if (typeof id === "string" && id.length > 0 && !unique.has(id)) unique.set(id, row);
    }
  }
  // Match SQLite's default BINARY ORDER BY id exactly. localeCompare can
  // order digits and letters differently, which could skip rows at a cursor
  // boundary when pages from multiple D1 shards are merged.
  const sorted = [...unique.values()].sort((left, right) => {
    const leftId = String(left["id"]);
    const rightId = String(right["id"]);
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
  });
  const hasMore = sorted.length > limit;
  const rows = sorted.slice(0, limit);
  const lastId = rows[rows.length - 1]?.["id"];
  return {
    rows,
    has_more: hasMore,
    next_cursor: hasMore && typeof lastId === "string" ? lastId : null,
  };
}

export function toD1ImportValue(column: string, value: unknown): string | number | null {
  if (value == null) return null;
  if (BOOLEAN_COLUMNS.has(column)) {
    if (value === true || value === 1 || value === "1" || String(value).toLowerCase() === "true") return 1;
    if (value === false || value === 0 || value === "0" || String(value).toLowerCase() === "false") return 0;
    throw new Error("INVALID_BOOLEAN_VALUE");
  }
  if (typeof value === "string" || typeof value === "number") {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("INVALID_NUMERIC_VALUE");
    return value;
  }
  if (typeof value === "object") {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error("UNSUPPORTED_IMPORT_VALUE");
    return serialized;
  }
  throw new Error("UNSUPPORTED_IMPORT_VALUE");
}
