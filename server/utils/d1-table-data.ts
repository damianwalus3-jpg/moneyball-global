import { predictionShardForUuid, type PredictionShard } from "./d1-shards";
import type { TableName } from "../../src/lib/types";

export interface D1TablePageResult {
  rows: Record<string, unknown>[];
  has_more: boolean;
  next_cursor: string | null;
}

export interface D1PredictionRestorePlacement {
  main: Record<string, unknown>[];
  predictions_a: Record<string, unknown>[];
  predictions_b: Record<string, unknown>[];
}

const BOOLEAN_COLUMNS = new Set([
  "verified",
  "is_system",
  "is_active",
  "include_in_official_finance",
  "disabled",
  "suspended",
]);

function compareBinary(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

/** SQLite BINARY order must match the keyset cursor used in SQL. */
export function mergeD1TablePages(
  pages: Record<string, unknown>[][],
  limit: number,
): D1TablePageResult {
  const size = Math.max(1, Math.min(500, Math.trunc(limit) || 250));
  const unique = new Map<string, Record<string, unknown>>();
  for (const page of pages) {
    for (const row of page) {
      const id = row["id"];
      if (typeof id === "string" && id.length > 0 && !unique.has(id)) unique.set(id, row);
    }
  }
  const sorted = [...unique.values()].sort((left, right) =>
    compareBinary(String(left["id"]), String(right["id"])),
  );
  const hasMore = sorted.length > size;
  const rows = sorted.slice(0, size);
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

/** Keep all references in the operational DB; archive the rest deterministically. */
export function partitionD1PredictionRows(
  rows: Record<string, unknown>[],
  referencedIds: ReadonlySet<string>,
): D1PredictionRestorePlacement {
  const placement: D1PredictionRestorePlacement = {
    main: [],
    predictions_a: [],
    predictions_b: [],
  };
  for (const row of rows) {
    const id = String(row["id"] ?? "");
    if (!id) throw new Error("IMPORT_ROW_ID_REQUIRED");
    if (referencedIds.has(id)) {
      placement.main.push(row);
      continue;
    }
    const shard: PredictionShard = predictionShardForUuid(id);
    placement[shard].push(row);
  }
  return placement;
}


/**
 * Validate and scope one restored D1 row before any batch write.
 * The authenticated session owner is authoritative; backup owner IDs can
 * never redirect a restore into another account.
 */
export function normalizeD1ImportRow(
  table: TableName,
  row: Record<string, unknown>,
  ownerId: string,
  columns: readonly string[],
): Record<string, unknown> | null {
  const id = row["id"];
  if (typeof id !== "string" || !id.trim() || id.length > 128) {
    throw new Error("IMPORT_ROW_ID_REQUIRED");
  }
  if (table === "moneyball_tracker_categories" &&
      (row["is_system"] === true || Number(row["is_system"] ?? 0) === 1 || row["owner_id"] === null)) {
    return null;
  }
  if (row["owner_id"] !== undefined && String(row["owner_id"]) !== ownerId) {
    throw new Error("IMPORT_ROW_WRONG_OWNER");
  }
  const available = new Set(columns);
  if (!available.has("id") || !available.has("owner_id")) throw new Error("D1_TARGET_SCHEMA_UNAVAILABLE");

  const normalized: Record<string, unknown> = {};
  for (const column of columns) {
    if (column === "owner_id") {
      normalized[column] = ownerId;
    } else if (Object.prototype.hasOwnProperty.call(row, column)) {
      normalized[column] = row[column];
    }
  }
  return normalized;
}
