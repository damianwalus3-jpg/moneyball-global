import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, parseJson, validOrigin } from "../../../../utils/d1-auth";

type Body = { coupon_id?: string; title?: string };
export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const body = await parseJson<Body>(request);
  if (!body) return jsonResponse({ ok: false, error: "INVALID_JSON_BODY" }, 400);
  const couponId = String(body.coupon_id ?? "");
  const title = String(body.title ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(couponId) || !title || title.length > 120) {
    return jsonResponse({ ok: false, error: "INVALID_JACKPOT_ENTRY" }, 400);
  }
  try {
    const coupon = await db.prepare("SELECT id FROM coupons WHERE id = ? AND owner_id = ? LIMIT 1")
      .bind(couponId, user.id).first<{ id: string }>();
    if (!coupon) return jsonResponse({ ok: false, error: "COUPON_NOT_FOUND_OR_NOT_OWNED" }, 404);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.prepare(
      "INSERT INTO moneyball_jackpot_entries (id, owner_id, sequence_no, coupon_id, title, notes, created_at) SELECT ?, ?, COALESCE(MAX(sequence_no), 0) + 1, ?, ?, NULL, ? FROM moneyball_jackpot_entries WHERE owner_id = ?",
    ).bind(id, user.id, couponId, title, now, user.id).run();
    return jsonResponse({ ok: true, id });
  } catch {
    return jsonResponse({ ok: false, error: "JACKPOT_ENTRY_WRITE_FAILED" }, 503);
  }
});
