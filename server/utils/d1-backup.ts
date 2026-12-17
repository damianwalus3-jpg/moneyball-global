import { TABLES_IN_ORDER, type TableName } from "../../src/lib/types";
import { predictionShardForUuid } from "./d1-shards";
import type { D1DatabaseBinding, D1Statement } from "./d1-auth";

export interface D1BackupPage {
  rows: Record<string, unknown>[];
  has_more: boolean;
  next_cursor: string | null;
}

function compareBinary(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

export function isD1BackupTable(value: string): value is TableName {
  return (TABLES_IN_ORDER as readonly string[]).includes(value);
}

/** Merge main + prediction-shard keyset pages using SQLite's BINARY ID order. */
export function mergeD1BackupRows(
  groups: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>,
  limit: number,
): D1BackupPage {
  const size = Math.max(1, Math.min(200, Math.trunc(limit) || 100));
  const unique = new Map<string, Record<string, unknown>>();
  for (const group of groups) {
    for (const row of group) {
      const id = typeof row["id"] === "string" ? row["id"] : "";
      if (id && !unique.has(id)) unique.set(id, row);
    }
  }
  const ordered = [...unique.values()].sort((left, right) =>
    compareBinary(String(left["id"]), String(right["id"])),
  );
  const page = ordered.slice(0, size);
  const last = page[page.length - 1];
  return {
    rows: page,
    has_more: ordered.length > size,
    next_cursor: ordered.length > size && last ? String(last["id"]) : null,
  };
}

export function validateD1BackupCursor(value: string | null): boolean {
  return value == null || (value.length > 0 && value.length <= 128 && !value.includes("\u0000"));
}

/** Normalize a legacy 2.0 backup row using the target D1 table's live schema. */
export function normalizeD1BackupRow(
  table: TableName,
  input: Record<string, unknown>,
  ownerId: string,
  allowedColumns: readonly string[],
): Record<string, unknown> | null {
  if (typeof input["id"] !== "string" || !input["id"].trim() || input["id"].length > 128) {
    throw new Error("Każdy rekord kopii musi mieć prawidłowe id.");
  }
  if (table === "moneyball_tracker_categories" &&
      (input["is_system"] === true || Number(input["is_system"] ?? 0) === 1 || input["owner_id"] == null)) {
    return null;
  }
  if (input["owner_id"] != null && String(input["owner_id"]) !== ownerId) {
    throw new Error("Kopia zawiera rekord należący do innego konta.");
  }

  const allowed = new Set(allowedColumns);
  const output: Record<string, unknown> = {};
  for (const column of allowedColumns) {
    if (!allowed.has(column)) continue;
    if (column === "owner_id") {
      output[column] = ownerId;
      continue;
    }
    const value = input[column];
    if (value === undefined) continue;
    output[column] = value;
  }
  if (!("id" in output)) throw new Error("Tabela docelowa nie obsługuje kolumny id.");
  if ("owner_id" in output && output["owner_id"] !== ownerId) {
    throw new Error("Rekord kopii nie należy do zalogowanego konta.");
  }
  return output;
}

function sqliteValue(value: unknown): string | number | null {
  if (value == null) return null;
  if (typeof value === "string" || typeof value === "number") {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Kopia zawiera nieprawidłową liczbę.");
    return value;
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  return JSON.stringify(value);
}

export function makeD1BackupInsert(
  db: D1DatabaseBinding,
  table: TableName,
  row: Record<string, unknown>,
  allowedColumns: readonly string[],
): D1Statement {
  const columns = allowedColumns.filter((column) => Object.prototype.hasOwnProperty.call(row, column));
  if (!columns.includes("id")) throw new Error("Brak kolumny id w rekordzie kopii.");
  const placeholders = columns.map(() => "?").join(",");
  const values = columns.map((column) => sqliteValue(row[column]));
  return db.prepare(
    "INSERT OR IGNORE INTO " + table + " (" + columns.join(",") + ") VALUES (" + placeholders + ")",
  ).bind(...values);
}

export function makeD1BackupInsertBatch(
  db: D1DatabaseBinding,
  table: TableName,
  rows: Record<string, unknown>[],
  allowedColumns: readonly string[],
): D1Statement[] {
  return rows.map((row) => makeD1BackupInsert(db, table, row, allowedColumns));
}

export function predictionRestorePlacement(
  rows: Record<string, unknown>[],
  referencedIds: ReadonlySet<string>,
): { main: Record<string, unknown>[]; predictions_a: Record<string, unknown>[]; predictions_b: Record<string, unknown>[] } {
  const output = {
    main: [] as Record<string, unknown>[],
    predictions_a: [] as Record<string, unknown>[],
    predictions_b: [] as Record<string, unknown>[],
  };
  for (const row of rows) {
    const id = String(row["id"] ?? "");
    if (referencedIds.has(id)) {
      output.main.push(row);
      continue;
    }
    const shard = predictionShardForUuid(id);
    output[shard].push(row);
  }
  return output;
}
