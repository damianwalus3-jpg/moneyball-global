import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, parseJson, validOrigin } from "../../../../utils/d1-auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const body = await parseJson<Record<string, unknown>>(request);
  const id = typeof body?.["id"] === "string" ? body["id"] : "";
  if (!UUID.test(id)) return jsonResponse({ ok: false, error: "INVALID_PREDICTION_ID" }, 400);

  try {
    const linked = await db.prepare(
      "SELECT 1 AS used FROM coupon_legs WHERE owner_id = ? AND prediction_id = ? LIMIT 1",
    ).bind(user.id, id).first<{ used: number }>();
    if (linked) return jsonResponse({ ok: false, error: "PREDICTION_ALREADY_USED_IN_COUPON" }, 409);

    const stores = [db, a, b];
    const found = await Promise.all(stores.map((store) => store.prepare(
      "SELECT id FROM predictions WHERE owner_id = ? AND id = ? LIMIT 1",
    ).bind(user.id, id).first<{ id: string }>()));
    if (!found.some(Boolean)) return jsonResponse({ ok: false, error: "PREDICTION_NOT_FOUND_OR_NOT_OWNED" }, 404);

    const results = await Promise.all(stores.map((store) => store.prepare(
      "DELETE FROM predictions WHERE owner_id = ? AND id = ?",
    ).bind(user.id, id).run()));
    const changes = results.reduce((sum, result) => sum + Number(result.meta?.changes ?? 0), 0);
    return changes > 0
      ? jsonResponse({ ok: true, deleted: true })
      : jsonResponse({ ok: false, error: "PREDICTION_NOT_FOUND_OR_NOT_OWNED" }, 404);
  } catch (error) {
    console.error("[d1-prediction-delete] failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "PREDICTION_DELETE_FAILED" }, 503);
  }
});
