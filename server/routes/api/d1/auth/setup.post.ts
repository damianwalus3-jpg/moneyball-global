import { defineHandler } from "nitro";
import {
  allowAuthAttempt,
  constantTimeEqual,
  createSession,
  getD1Environment,
  jsonResponse,
  parseJson,
  validOrigin,
  OWNER_KEY_AUTH_MARKER,
} from "../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "ORIGIN_NOT_ALLOWED" }, 403);

  const environment = getD1Environment(request);
  const db = environment?.DB;
  const accessKey = environment?.MONEYBALL_OWNER_SETUP_CODE;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  if (!accessKey || accessKey.length < 24) {
    return jsonResponse({ ok: false, error: "OWNER_SETUP_NOT_CONFIGURED" }, 503);
  }

  const body = await parseJson<Record<string, unknown>>(request);
  const setupCodeValue = body?.["setupCode"];
  const emailValue = body?.["email"];
  const suppliedKey = typeof setupCodeValue === "string" ? setupCodeValue : "";
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";

  try {
    if (!(await allowAuthAttempt(db, request, email || "owner-setup", 3))) {
      return jsonResponse({ ok: false, error: "TOO_MANY_SETUP_ATTEMPTS" }, 429, { "Retry-After": "600" });
    }
  } catch (error) {
    console.error("Moneyball D1 auth rate-limit check failed", error instanceof Error ? error.name : "UnknownError");
    return jsonResponse({ ok: false, error: "OWNER_RATE_LIMIT_UNAVAILABLE" }, 503);
  }

  if (!constantTimeEqual(suppliedKey, accessKey)) {
    return jsonResponse({ ok: false, error: "INVALID_SETUP_CODE" }, 403);
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return jsonResponse({ ok: false, error: "INVALID_EMAIL" }, 400);
  }

  let stage = "OWNER_LOOKUP";
  try {
    const existing = await db.prepare(
      "SELECT id, email, disabled FROM app_users WHERE email = ? COLLATE NOCASE LIMIT 1",
    ).bind(email).first<{ id: string; email: string; disabled: number }>();

    stage = "OWNER_COUNT";
    const users = await db.prepare("SELECT COUNT(*) AS count FROM app_users").first<{ count: number }>();
    if (Number(users?.count ?? 0) === 0) {
      return jsonResponse({ ok: false, error: "OWNER_DATA_IMPORT_REQUIRED" }, 409);
    }
    if (!existing) {
      return jsonResponse({ ok: false, error: "OWNER_ACCOUNT_NOT_FOUND" }, 409);
    }
    if (existing.disabled) return jsonResponse({ ok: false, error: "ACCOUNT_DISABLED" }, 403);

    // Keep the imported owner ID intact; only switch its authentication marker.
    stage = "ACCESS_MARKER_SAVE";
    const update = await db.prepare(
      "UPDATE app_users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?",
    ).bind(OWNER_KEY_AUTH_MARKER, OWNER_KEY_AUTH_MARKER, new Date().toISOString(), existing.id).run();
    if (update.success === false) {
      return jsonResponse({ ok: false, error: "OWNER_ACCESS_KEY_SAVE_FAILED" }, 500);
    }

    stage = "SESSION_CREATE";
    const session = await createSession(db, existing.id);
    return jsonResponse(
      { ok: true, user: { id: existing.id, email }, expiresAt: session.expiresAt },
      201,
      { "Set-Cookie": session.cookie },
    );
  } catch (error) {
    console.error("Moneyball D1 owner activation failed", stage, error instanceof Error ? error.name : "UnknownError");
    return jsonResponse({ ok: false, error: "OWNER_SETUP_FAILED_" + stage }, 500);
  }
});
