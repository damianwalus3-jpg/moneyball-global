import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const scan = await db.prepare(
      "SELECT * FROM scan_runs WHERE owner_id = ? ORDER BY started_at DESC, id DESC LIMIT 1",
    ).bind(user.id).first<Record<string, unknown>>();

    return jsonResponse({
      ok: true,
      scan: scan ? { ...scan, matches_count: scan["matches_found"] ?? 0 } : null,
    });
  } catch {
    return jsonResponse({ ok: false, error: "LATEST_SCAN_QUERY_FAILED" }, 503);
  }
});
