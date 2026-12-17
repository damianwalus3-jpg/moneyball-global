import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const rawIds = new URL(request.url).searchParams.get("ids") ?? "";
  const ids = [...new Set(rawIds.split(",").filter(Boolean))];
  if (ids.length > 100 || ids.some((id) => !UUID.test(id))) {
    return jsonResponse({ ok: false, error: "INVALID_PREDICTION_IDS" }, 400);
  }
  if (!ids.length) return jsonResponse({ ok: true, legs: [] });

  try {
    const legs: Record<string, unknown>[] = [];
    for (let offset = 0; offset < ids.length; offset += 80) {
      const chunk = ids.slice(offset, offset + 80);
      const placeholders = chunk.map(() => "?").join(",");
      const result = await db.prepare(
        "SELECT * FROM coupon_legs WHERE owner_id = ? AND prediction_id IN (" + placeholders + ")",
      ).bind(user.id, ...chunk).all<Record<string, unknown>>();
      legs.push(...(result.results ?? []));
    }
    return jsonResponse({ ok: true, legs });
  } catch (error) {
    console.error("[d1-prediction-coupon-legs] failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "PREDICTION_COUPON_LEGS_QUERY_FAILED" }, 503);
  }
});
