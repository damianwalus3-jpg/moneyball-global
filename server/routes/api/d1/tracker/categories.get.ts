import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  try {
    const result = await db.prepare(
      "SELECT id, owner_id, category_key, display_name, description, category_group, sort_order, is_system, is_active, include_in_official_finance, created_at FROM moneyball_tracker_categories WHERE owner_id IS NULL OR owner_id = ? ORDER BY sort_order ASC, display_name COLLATE NOCASE ASC",
    ).bind(user.id).all<Record<string, unknown>>();
    return jsonResponse({ ok: true, categories: (result.results ?? []).map((row) => ({
      ...row,
      is_system: Number(row["is_system"]) === 1,
      is_active: Number(row["is_active"]) === 1,
      include_in_official_finance: Number(row["include_in_official_finance"]) === 1,
    })) });
  } catch {
    return jsonResponse({ ok: false, error: "TRACKER_CATEGORIES_QUERY_FAILED" }, 503);
  }
});
