import { defineHandler } from "nitro";
import {
  allowAuthAttempt,
  constantTimeEqual,
  createSession,
  getD1Environment,
  hashPassword,
  jsonResponse,
  parseJson,
  randomSalt,
  validOrigin,
} from "../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "ORIGIN_NOT_ALLOWED" }, 403);

  const environment = getD1Environment(request);
  const db = environment?.DB;
  const setupCode = environment?.MONEYBALL_OWNER_SETUP_CODE;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  if (!setupCode || setupCode.length < 24) {
    return jsonResponse({ ok: false, error: "OWNER_SETUP_NOT_CONFIGURED" }, 503);
  }

  const body = await parseJson<Record<string, unknown>>(request);
  const setupCodeValue = body?.["setupCode"];
  const emailValue = body?.["email"];
  const passwordValue = body?.["password"];
  const suppliedCode = typeof setupCodeValue === "string" ? setupCodeValue : "";
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";
  const password = typeof passwordValue === "string" ? passwordValue : "";
  if (!(await allowAuthAttempt(db, request, email || "owner-setup", 3))) {
    return jsonResponse({ ok: false, error: "TOO_MANY_SETUP_ATTEMPTS" }, 429, { "Retry-After": "600" });
  }
  if (!constantTimeEqual(suppliedCode, setupCode)) {
    return jsonResponse({ ok: false, error: "INVALID_SETUP_CODE" }, 403);
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return jsonResponse({ ok: false, error: "INVALID_EMAIL" }, 400);
  }
  if (password.length < 12 || password.length > 128) {
    return jsonResponse({ ok: false, error: "PASSWORD_MUST_BE_12_TO_128_CHARACTERS" }, 400);
  }

  try {
    const existing = await db.prepare(
      "SELECT id, email, password_hash, disabled FROM app_users WHERE email = ? COLLATE NOCASE LIMIT 1",
    ).bind(email).first<{ id: string; email: string; password_hash: string; disabled: number }>();
    const users = await db.prepare("SELECT COUNT(*) AS count FROM app_users").first<{ count: number }>();
    const initialized = Number(users?.count ?? 0);

    if (existing?.disabled) return jsonResponse({ ok: false, error: "ACCOUNT_DISABLED" }, 403);
    if (existing?.password_hash) return jsonResponse({ ok: false, error: "ACCOUNT_ALREADY_INITIALIZED" }, 409);
    if (!existing && initialized > 0) {
      return jsonResponse({ ok: false, error: "OWNER_ACCOUNT_NOT_FOUND; CHECK_IMPORTED_OWNER_EMAIL" }, 409);
    }

    const userId = existing?.id ?? crypto.randomUUID();
    const salt = randomSalt();
    const passwordHash = await hashPassword(password, salt);
    const now = new Date().toISOString();

    if (existing) {
      await db.prepare(
        "UPDATE app_users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ? AND password_hash = ''",
      ).bind(passwordHash, salt, now, userId).run();
    } else {
      await db.prepare(
        "INSERT INTO app_users (id, email, password_hash, password_salt, created_at, updated_at, disabled) VALUES (?, ?, ?, ?, ?, ?, 0)",
      ).bind(userId, email, passwordHash, salt, now, now).run();
    }

    const session = await createSession(db, userId);
    return jsonResponse(
      { ok: true, user: { id: userId, email }, expiresAt: session.expiresAt },
      201,
      { "Set-Cookie": session.cookie },
    );
  } catch {
    return jsonResponse({ ok: false, error: "OWNER_SETUP_FAILED" }, 500);
  }
});
