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
      "SELECT id, owner_id, sequence_no, coupon_id, title, notes, created_at FROM moneyball_jackpot_entries WHERE owner_id = ? ORDER BY sequence_no ASC",
    ).bind(user.id).all<Record<string, unknown>>();
    return jsonResponse({ ok: true, entries: result.results ?? [] });
  } catch {
    return jsonResponse({ ok: false, error: "TRACKER_JACKPOT_QUERY_FAILED" }, 503);
  }
});
