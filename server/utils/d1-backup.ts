import { COLUMNS } from "../../src/lib/schema";
import { TABLES_IN_ORDER, type TableName } from "../../src/lib/types";
import { predictionShardForUuid } from "./d1-shards";
import type { D1DatabaseBinding, D1Statement } from "./d1-auth";

export interface D1BackupPage {
  rows: Record<string, unknown>[];
  has_more: boolean;
  next_cursor: string | null;
}

export function isD1BackupTable(value: string): value is TableName {
  return (TABLES_IN_ORDER as readonly string[]).includes(value);
}

export function mergeD1BackupRows(
  groups: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>,
  limit: number,
): D1BackupPage {
  const size = Math.max(1, Math.min(200, Math.trunc(limit) || 200));
  const unique = new Map<string, Record<string, unknown>>();
  for (const group of groups) {
    for (const row of group) {
      const id = typeof row["id"] === "string" ? row["id"] : "";
      if (id && !unique.has(id)) unique.set(id, row);
    }
  }
  const ordered = [...unique.values()].sort((left, right) =>
    String(left["id"]).localeCompare(String(right["id"])),
  );
  const page = ordered.slice(0, size);
  const last = page[page.length - 1];
  return {
    rows: page,
    has_more: ordered.length > size,
    next_cursor: ordered.length > size && last ? String(last["id"]) : null,
  };
}

export function normalizeD1BackupRow(
  table: TableName,
  input: Record<string, unknown>,
  ownerId: string,
): Record<string, unknown> | null {
  if (typeof input["id"] !== "string" || !input["id"].trim() || input["id"].length > 128) {
    throw new Error("Każdy rekord kopii musi mieć prawidłowe id.");
  }
  if (table === "moneyball_tracker_categories" &&
      (input["is_system"] === true || Number(input["is_system"] ?? 0) === 1 || input["owner_id"] == null)) {
    return null;
  }

  const allowed = COLUMNS[table] as readonly string[];
  const output: Record<string, unknown> = {};
  for (const column of allowed) {
    if (column === "owner_id") {
      output[column] = ownerId;
      continue;
    }
    const value = input[column];
    if (value === undefined) continue;
    output[column] = value;
  }
  return output;
}

function sqliteValue(value: unknown): string | number | null {
  if (value == null) return null;
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  return JSON.stringify(value);
}

export function buildD1BackupInsert(
  table: TableName,
  row: Record<string, unknown>,
): D1Statement {
  const columns = COLUMNS[table];
  const placeholders = columns.map(() => "?").join(",");
  const values = columns.map((column) => sqliteValue(row[column]));
  // Column names come only from the fixed schema allowlist above.
  return {
    bind: (..._values: (string | number | null)[]) => { throw new Error("Unbound insert statement."); },
    all: async () => ({ results: [], success: false }),
    first: async () => null,
    run: async () => ({ success: false }),
    prepare: undefined as never,
  } as unknown as D1Statement;
}

export function makeD1BackupInsert(
  db: D1DatabaseBinding,
  table: TableName,
  row: Record<string, unknown>,
): D1Statement {
  const columns = COLUMNS[table];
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
): D1Statement[] {
  return rows.map((row) => makeD1BackupInsert(db, table, row));
}

export function predictionRestorePlacement(
  rows: Record<string, unknown>[],
  referencedIds: ReadonlySet<string>,
): { main: Record<string, unknown>[]; predictions_a: Record<string, unknown>[]; predictions_b: Record<string, unknown>[] } {
  const output = { main: [] as Record<string, unknown>[], predictions_a: [] as Record<string, unknown>[], predictions_b: [] as Record<string, unknown>[] };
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
