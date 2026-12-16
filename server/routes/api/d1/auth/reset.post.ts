import { defineHandler } from "nitro";
import {
  allowAuthAttempt,
  constantTimeEqual,
  createSession,
  getD1Environment,
  hashPassword,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "ORIGIN_NOT_ALLOWED" }, 403);

  const environment = getD1Environment(request);
  const db = environment?.DB;
  const recoveryKey = environment?.MONEYBALL_OWNER_SETUP_CODE;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  if (!recoveryKey || recoveryKey.length < 24) {
    return jsonResponse({ ok: false, error: "OWNER_SETUP_NOT_CONFIGURED" }, 503);
  }

  const body = await parseJson<Record<string, unknown>>(request);
  const emailValue = body?.["email"];
  const codeValue = body?.["setupCode"];
  const passwordValue = body?.["password"];
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";
  const suppliedKey = typeof codeValue === "string" ? codeValue : "";
  const password = typeof passwordValue === "string" ? passwordValue : "";

  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return jsonResponse({ ok: false, error: "INVALID_EMAIL" }, 400);
  }
  if (password.length < 12 || password.length > 128) {
    return jsonResponse({ ok: false, error: "INVALID_PASSWORD" }, 400);
  }

  try {
    if (!(await allowAuthAttempt(db, request, email, 3))) {
      return jsonResponse({ ok: false, error: "TOO_MANY_SETUP_ATTEMPTS" }, 429, { "Retry-After": "600" });
    }
  } catch {
    return jsonResponse({ ok: false, error: "AUTHENTICATION_UNAVAILABLE" }, 503);
  }

  if (!constantTimeEqual(suppliedKey, recoveryKey)) {
    return jsonResponse({ ok: false, error: "INVALID_SETUP_CODE" }, 403);
  }

  try {
    const owner = await db.prepare(
      "SELECT id, email, disabled FROM app_users WHERE email = ? COLLATE NOCASE LIMIT 1",
    ).bind(email).first<{ id: string; email: string; disabled: number }>();
    if (!owner) return jsonResponse({ ok: false, error: "OWNER_ACCOUNT_NOT_FOUND" }, 404);
    if (owner.disabled) return jsonResponse({ ok: false, error: "ACCOUNT_DISABLED" }, 403);

    const now = new Date().toISOString();
    const credentials = await hashPassword(password);
    const results = await db.batch([
      db.prepare(
        "UPDATE app_users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ? AND disabled = 0",
      ).bind(credentials.password_hash, credentials.password_salt, now, owner.id),
      db.prepare(
        "UPDATE app_sessions SET expires_at = ? WHERE user_id = ? AND expires_at > ?",
      ).bind(now, owner.id, now),
    ]);
    if (results.length !== 2 || results.some((result) => !result.success)) {
      return jsonResponse({ ok: false, error: "PASSWORD_RESET_FAILED" }, 503);
    }

    const session = await createSession(db, owner.id);
    return jsonResponse(
      { ok: true, user: { id: owner.id, email: owner.email }, expiresAt: session.expiresAt },
      200,
      { "Set-Cookie": session.cookie },
    );
  } catch {
    return jsonResponse({ ok: false, error: "PASSWORD_RESET_FAILED" }, 503);
  }
});
