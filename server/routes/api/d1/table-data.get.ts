import { defineHandler } from "nitro";
import { TABLES_IN_ORDER, type TableName } from "../../../../src/lib/types";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../utils/d1-auth";
import { mergeD1TablePages } from "../../../utils/d1-table-data";

const ALLOWED = new Set<string>(TABLES_IN_ORDER);

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const params = new URL(request.url).searchParams;
  const tableValue = params.get("table") ?? "";
  if (!ALLOWED.has(tableValue)) return jsonResponse({ ok: false, error: "INVALID_TABLE" }, 400);
  const table = tableValue as TableName;
  const cursor = params.get("cursor") ?? "";
  if (cursor.length > 128 || cursor.includes("\u0000")) {
    return jsonResponse({ ok: false, error: "INVALID_CURSOR" }, 400);
  }
  const requestedLimit = Number(params.get("limit") ?? 250);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 500) {
    return jsonResponse({ ok: false, error: "INVALID_PAGE_LIMIT" }, 400);
  }

  const stores = table === "predictions"
    ? [db, env.PREDICTIONS_A, env.PREDICTIONS_B]
    : [db];
  if (stores.some((store) => !store)) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }

  try {
    // Export the complete live D1 row shape, not the legacy Supabase column
    // allowlist. This preserves D1-only fields such as kickoff_date, league,
    // locked match IDs and the expanded results/odds data.
    const sourceLimit = table === "predictions" ? requestedLimit * 3 + 1 : requestedLimit + 1;
    const pages = await Promise.all(stores.map(async (store) => {
      const result = await store!.prepare(
        "SELECT * FROM " + table +
        " WHERE owner_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
      ).bind(user.id, cursor, sourceLimit).all<Record<string, unknown>>();
      return result.results ?? [];
    }));
    return jsonResponse({
      ok: true,
      table,
      ...mergeD1TablePages(pages, requestedLimit),
    });
  } catch (error) {
    console.error("[d1-table-export] failed", table, error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "TABLE_EXPORT_FAILED" }, 503);
  }
});
