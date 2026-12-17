import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, parseJson, validOrigin } from "../../../../utils/d1-auth";

type Body = { action?: string; id?: string; category_key?: string; display_name?: string; description?: string | null; category_group?: string; sort_order?: number; is_active?: boolean };

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const body = await parseJson<Body>(request);
  if (!body) return jsonResponse({ ok: false, error: "INVALID_JSON_BODY" }, 400);
  const now = new Date().toISOString();
  try {
    if (body.action === "create") {
      const key = String(body.category_key ?? "").trim().toUpperCase();
      const name = String(body.display_name ?? "").trim();
      const group = body.category_group;
      const sortOrder = Number(body.sort_order);
      if (!/^[A-Z0-9_]{2,80}$/.test(key) || !name || name.length > 80 ||
          (group !== "CORE" && group !== "SPORT") || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000) {
        return jsonResponse({ ok: false, error: "INVALID_TRACKER_CATEGORY" }, 400);
      }
      const exists = await db.prepare(
        "SELECT id FROM moneyball_tracker_categories WHERE category_key = ? AND (owner_id IS NULL OR owner_id = ?) LIMIT 1",
      ).bind(key, user.id).first<{ id: string }>();
      if (exists) return jsonResponse({ ok: false, error: "TRACKER_CATEGORY_KEY_EXISTS" }, 409);
      const id = crypto.randomUUID();
      await db.prepare(
        "INSERT INTO moneyball_tracker_categories (id, owner_id, category_key, display_name, description, category_group, sort_order, is_system, include_in_official_finance, created_at, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 1)",
      ).bind(id, user.id, key, name, String(body.description ?? "").trim().slice(0, 240) || null, group, sortOrder, now).run();
      return jsonResponse({ ok: true, id });
    }
    if (body.action === "update" || body.action === "archive") {
      const id = String(body.id ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonResponse({ ok: false, error: "INVALID_CATEGORY_ID" }, 400);
      const existing = await db.prepare(
        "SELECT id, is_system FROM moneyball_tracker_categories WHERE id = ? AND owner_id = ? LIMIT 1",
      ).bind(id, user.id).first<{ id: string; is_system: number }>();
      if (!existing || Number(existing.is_system) === 1) return jsonResponse({ ok: false, error: "TRACKER_CATEGORY_NOT_FOUND_OR_IMMUTABLE" }, 404);
      if (body.action === "archive") {
        await db.prepare("UPDATE moneyball_tracker_categories SET is_active = ? WHERE id = ? AND owner_id = ? AND is_system = 0")
          .bind(body.is_active === true ? 1 : 0, id, user.id).run();
      } else {
        const name = String(body.display_name ?? "").trim();
        if (!name || name.length > 80) return jsonResponse({ ok: false, error: "INVALID_TRACKER_CATEGORY_NAME" }, 400);
        await db.prepare("UPDATE moneyball_tracker_categories SET display_name = ?, description = ? WHERE id = ? AND owner_id = ? AND is_system = 0")
          .bind(name, String(body.description ?? "").trim().slice(0, 240) || null, id, user.id).run();
      }
      return jsonResponse({ ok: true, id });
    }
    return jsonResponse({ ok: false, error: "INVALID_TRACKER_CATEGORY_ACTION" }, 400);
  } catch {
    return jsonResponse({ ok: false, error: "TRACKER_CATEGORY_WRITE_FAILED" }, 503);
  }
});
