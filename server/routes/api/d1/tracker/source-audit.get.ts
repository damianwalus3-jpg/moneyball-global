import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const limit = Math.max(1, Math.min(500, Number(new URL(request.url).searchParams.get("limit") ?? 25) || 25));
  const offset = Math.max(0, Math.min(1_000_000, Number(new URL(request.url).searchParams.get("offset") ?? 0) || 0));
  try {
    const query = "SELECT id, entity_type, entity_id, previous_source_class, new_source_class, note, changed_by, changed_at FROM moneyball_tracker_source_audit WHERE owner_id = ? ORDER BY changed_at DESC, id DESC LIMIT ? OFFSET ?";
    const [main, shardA, shardB] = await Promise.all([
      db.prepare(query).bind(user.id, limit + offset, 0).all<Record<string, unknown>>(),
      a.prepare(query).bind(user.id, limit + offset, 0).all<Record<string, unknown>>(),
      b.prepare(query).bind(user.id, limit + offset, 0).all<Record<string, unknown>>(),
    ]);
    const merged = [...(main.results ?? []), ...(shardA.results ?? []), ...(shardB.results ?? [])]
      .sort((x, y) => String(y["changed_at"]).localeCompare(String(x["changed_at"])) || String(y["id"]).localeCompare(String(x["id"])))
      .slice(offset, offset + limit);
    return jsonResponse({ ok: true, rows: merged, next_offset: offset + merged.length, has_more: merged.length === limit });
  } catch {
    return jsonResponse({ ok: false, error: "TRACKER_SOURCE_AUDIT_QUERY_FAILED" }, 503);
  }
});
