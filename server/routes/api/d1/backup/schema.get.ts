import { defineHandler } from "nitro";
import { COLUMNS, OWNER_COLUMN } from "../../../../../src/lib/schema";
import { TABLES_IN_ORDER, type TableName } from "../../../../../src/lib/types";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../../utils/d1-auth";

type TableCheck =
  | { table: TableName; status: "ok"; count: number | null }
  | { table: TableName; status: "missing_table"; message: string }
  | { table: TableName; status: "missing_columns"; missing: string[]; count: number | null }
  | { table: TableName; status: "error"; message: string };

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB, predictionsA = env?.PREDICTIONS_A, predictionsB = env?.PREDICTIONS_B;
  if (!db || !predictionsA || !predictionsB) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const tables: TableCheck[] = [];
  const warnings: string[] = [];
  try {
    for (const table of TABLES_IN_ORDER) {
      const stores = table === "predictions" ? [db, predictionsA, predictionsB] : [db];
      const inspections = await Promise.all(stores.map(async (store) => {
        const exists = await store.prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
        ).bind(table).first<{ name: string }>();
        if (!exists) return { exists: false, missing: [...COLUMNS[table]], count: null as number | null };
        const info = await store.prepare("PRAGMA table_info(" + table + ")").all<{ name: string }>();
        const available = new Set((info.results ?? []).map((column) => column.name));
        const missing = COLUMNS[table].filter((column) => !available.has(column));
        const predicate = table === "moneyball_tracker_categories"
          ? "(owner_id IS NULL OR owner_id = ?)"
          : OWNER_COLUMN + " = ?";
        const count = await store.prepare(
          "SELECT COUNT(*) AS count FROM " + table + " WHERE " + predicate,
        ).bind(user.id).first<{ count: number }>();
        return { exists: true, missing, count: Number(count?.count ?? 0) };
      }));
      if (inspections.some((item) => !item.exists)) {
        tables.push({ table, status: "missing_table", message: table + " nie istnieje w co najmniej jednej wymaganej bazie D1." });
        continue;
      }
      const missing = [...new Set(inspections.flatMap((item) => item.missing))];
      const count = inspections.reduce((sum, item) => sum + Number(item.count ?? 0), 0);
      if (missing.length) {
        tables.push({ table, status: "missing_columns", missing, count });
      } else {
        tables.push({ table, status: "ok", count });
      }
    }

    return jsonResponse({
      ok: true,
      report: {
        checkedAt: new Date().toISOString(),
        ownerColumn: OWNER_COLUMN,
        tables,
        warnings,
        // All backup, restore and table APIs require the HttpOnly D1 session cookie.
        anonymousAccess: "blocked",
        backend: "Cloudflare D1",
      },
    });
  } catch (error) {
    console.error("[d1-backup-schema] check failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "D1_SCHEMA_CHECK_FAILED" }, 503);
  }
});
