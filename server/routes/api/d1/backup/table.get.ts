import { defineHandler } from "nitro";
import { COLUMNS } from "../../../../../src/lib/schema";
import { type TableName } from "../../../../../src/lib/types";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../../utils/d1-auth";
import { isD1BackupTable, mergeD1BackupRows } from "../../../../../utils/d1-backup";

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

  const params = new URL(request.url).searchParams;
  const rawTable = params.get("table") ?? "";
  if (!isD1BackupTable(rawTable)) return jsonResponse({ ok: false, error: "INVALID_BACKUP_TABLE" }, 400);
  const table: TableName = rawTable;
  const rawCursor = params.get("after_id");
  if (rawCursor != null && (!rawCursor.trim() || rawCursor.length > 128)) {
    return jsonResponse({ ok: false, error: "INVALID_BACKUP_CURSOR" }, 400);
  }
  const requestedLimit = Number(params.get("limit") ?? 200);
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(200, Math.trunc(requestedLimit))) : 200;
  const columns = COLUMNS[table].join(",");

  try {
    if (table === "predictions") {
      // The backup exports the complete prediction set. Main and both archive
      // shards may contain mirrored IDs, so merge/dedupe before advancing cursor.
      const sourceLimit = limit * 3 + 1;
      const query = "SELECT " + columns + " FROM predictions WHERE owner_id = ?" +
        (rawCursor ? " AND id > ?" : "") + " ORDER BY id ASC LIMIT ?";
      const load = (store: typeof db) => rawCursor
        ? store.prepare(query).bind(user.id, rawCursor, sourceLimit).all<Record<string, unknown>>()
        : store.prepare(query).bind(user.id, sourceLimit).all<Record<string, unknown>>();
      const [mainRows, shardARows, shardBRows] = await Promise.all([
        load(db), load(predictionsA), load(predictionsB),
      ]);
      const page = mergeD1BackupRows([
        mainRows.results ?? [],
        shardARows.results ?? [],
        shardBRows.results ?? [],
      ], limit);
      return jsonResponse({
        ok: true, table, rows: page.rows,
        has_more: page.has_more, next_cursor: page.next_cursor,
      });
    }

    const ownerPredicate = table === "moneyball_tracker_categories"
      ? "(owner_id IS NULL OR owner_id = ?)"
      : "owner_id = ?";
    const query = "SELECT " + columns + " FROM " + table + " WHERE " + ownerPredicate +
      (rawCursor ? " AND id > ?" : "") + " ORDER BY id ASC LIMIT ?";
    const statement = rawCursor
      ? db.prepare(query).bind(user.id, rawCursor, limit + 1)
      : db.prepare(query).bind(user.id, limit + 1);
    const result = await statement.all<Record<string, unknown>>();
    const page = mergeD1BackupRows([result.results ?? []], limit);
    return jsonResponse({
      ok: true, table, rows: page.rows,
      has_more: page.has_more, next_cursor: page.next_cursor,
    });
  } catch (error) {
    console.error("[d1-backup-table] export failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "BACKUP_EXPORT_FAILED" }, 503);
  }
});
