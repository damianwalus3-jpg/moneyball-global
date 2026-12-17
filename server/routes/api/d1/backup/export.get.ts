import { defineHandler } from "nitro";
import { TABLES_IN_ORDER } from "../../../../src/lib/types";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import { isD1BackupTable, mergeD1BackupRows, validateD1BackupCursor } from "../../../../utils/d1-backup";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const params = new URL(request.url).searchParams;
  const tableValue = params.get("table") ?? "";
  const table = isD1BackupTable(tableValue) ? tableValue : null;
  if (!table || !(TABLES_IN_ORDER as readonly string[]).includes(table)) {
    return jsonResponse({ ok: false, error: "INVALID_BACKUP_TABLE" }, 400);
  }

  const cursor = params.get("after_id");
  if (!validateD1BackupCursor(cursor)) return jsonResponse({ ok: false, error: "INVALID_BACKUP_CURSOR" }, 400);
  const limit = Math.max(1, Math.min(200, Number(params.get("limit") ?? 100) || 100));

  try {
    const stores = table === "predictions" ? [db, a, b] : [db];
    // Pull up to 3x page size from every prediction store. The merge removes
    // mirrored IDs before advancing the shared cursor, so copies never truncate
    // the archive or create duplicate rows in the exported backup.
    const sourceLimit = table === "predictions" ? limit * 3 + 1 : limit + 1;
    const query = "SELECT * FROM " + table +
      " WHERE owner_id = ? AND id > ? ORDER BY id ASC LIMIT ?";
    const pages = await Promise.all(stores.map((store) =>
      store.prepare(query).bind(user.id, cursor ?? "", sourceLimit).all<Record<string, unknown>>(),
    ));
    const page = mergeD1BackupRows(
      pages.map((item) => item.results ?? []),
      limit,
    );

    return jsonResponse({
      ok: true,
      table,
      rows: page.rows,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    });
  } catch (error) {
    console.error("[d1-backup-export] failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "BACKUP_EXPORT_FAILED" }, 503);
  }
});
