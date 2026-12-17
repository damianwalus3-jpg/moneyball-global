import { defineHandler } from "nitro";
import { COLUMNS } from "../../../../src/lib/schema";
import { TABLES_IN_ORDER, type TableName } from "../../../../src/lib/types";
import { getD1Environment, getSessionUser, jsonResponse, parseJson, validOrigin } from "../../../utils/d1-auth";
import { toD1ImportValue } from "../../../utils/d1-table-data";

const ALLOWED = new Set<string>(TABLES_IN_ORDER);
const MAX_ROWS = 50;
const MAX_CELL_TEXT = 250_000;

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const body = await parseJson<Record<string, unknown>>(request);
  const tableValue = typeof body?.["table"] === "string" ? body["table"] : "";
  const rowsValue = body?.["rows"];
  if (!ALLOWED.has(tableValue) || !Array.isArray(rowsValue) || rowsValue.length > MAX_ROWS) {
    return jsonResponse({ ok: false, error: "INVALID_TABLE_IMPORT_BODY" }, 400);
  }
  if (rowsValue.length === 0) return jsonResponse({ ok: true, inserted: 0, skipped: 0 });
  const table = tableValue as TableName;

  try {
    const rows = rowsValue as unknown[];
    const ids = new Set<string>();
    const validRows: Record<string, unknown>[] = [];
    for (const [index, raw] of rows.entries()) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return jsonResponse({ ok: false, error: "INVALID_IMPORT_ROW", row: index + 1 }, 400);
      }
      const row = raw as Record<string, unknown>;
      const id = row["id"];
      if (typeof id !== "string" || !id.trim() || id.length > 128) {
        return jsonResponse({ ok: false, error: "IMPORT_ROW_ID_REQUIRED", row: index + 1 }, 400);
      }
      if (ids.has(id)) return jsonResponse({ ok: false, error: "DUPLICATE_IMPORT_ROW_ID", row: index + 1 }, 400);
      ids.add(id);
      for (const value of Object.values(row)) {
        if (typeof value === "string" && value.length > MAX_CELL_TEXT) {
          return jsonResponse({ ok: false, error: "IMPORT_CELL_TOO_LARGE", row: index + 1 }, 413);
        }
      }
      validRows.push(row);
    }

    // Existing IDs are checked before inserts. Re-imports are idempotent and
    // never update an existing record; owner_id is always set server-side.
    const placeholders = validRows.map(() => "?").join(",");
    const existing = await db.prepare(
      "SELECT id FROM " + table + " WHERE owner_id = ? AND id IN (" + placeholders + ")",
    ).bind(user.id, ...validRows.map((row) => String(row["id"]))).all<{ id: string }>();
    const existingIds = new Set((existing.results ?? []).map((row) => row.id));
    const missing = validRows.filter((row) => !existingIds.has(String(row["id"])));
    if (!missing.length) {
      return jsonResponse({ ok: true, inserted: 0, skipped: validRows.length });
    }

    const allowedColumns = COLUMNS[table];
    const statements = missing.map((row) => {
      const columns = allowedColumns.filter((column) =>
        column === "owner_id" || Object.prototype.hasOwnProperty.call(row, column),
      );
      const sql = "INSERT INTO " + table + " (" + columns.join(",") + ") VALUES (" +
        columns.map(() => "?").join(",") + ")";
      const values = columns.map((column) =>
        column === "owner_id" ? user.id : toD1ImportValue(column, row[column]),
      );
      return db.prepare(sql).bind(...values);
    });

    const results = await db.batch(statements);
    if (results.some((result) => !result.success)) {
      throw new Error("D1 rejected one or more imported records.");
    }
    return jsonResponse({
      ok: true,
      inserted: missing.length,
      skipped: validRows.length - missing.length,
    });
  } catch (error) {
    console.error("[d1-table-import] failed", table, error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "TABLE_IMPORT_CONSTRAINT_FAILED" }, 409);
  }
});
