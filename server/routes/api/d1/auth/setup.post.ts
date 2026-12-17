import { defineHandler } from "nitro";
import {
  allowAuthAttempt,
  constantTimeEqual,
  createSession,
  getD1Environment,
  jsonResponse,
  parseJson,
  validOrigin,
  hashPassword,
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
  const passwordValue = body?.["password"];
  const suppliedKey = typeof setupCodeValue === "string" ? setupCodeValue : "";
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";
  const password = typeof passwordValue === "string" ? passwordValue : "";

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
  if (password.length < 12 || password.length > 128) {
    return jsonResponse({ ok: false, error: "INVALID_PASSWORD" }, 400);
  }

  let stage = "OWNER_LOOKUP";
  try {
    const existing = await db.prepare(
      "SELECT id, email, disabled, password_hash, password_salt FROM app_users WHERE email = ? COLLATE NOCASE LIMIT 1",
    ).bind(email).first<{
      id: string;
      email: string;
      disabled: number;
      password_hash: string;
      password_salt: string;
    }>();

    stage = "OWNER_COUNT";
    const users = await db.prepare("SELECT COUNT(*) AS count FROM app_users").first<{ count: number }>();
    if (Number(users?.count ?? 0) === 0) {
      // A deliberately empty fresh D1 database may bootstrap exactly one new owner.
      // The one-time Worker secret is mandatory; the atomic INSERT prevents two
      // concurrent requests from claiming the first-owner slot.
      stage = "FIRST_OWNER_CREATE";
      const ownerId = crypto.randomUUID();
      const credentials = await hashPassword(password);
      const created = await db.prepare(
        "INSERT INTO app_users (id, email, password_hash, password_salt) " +
        "SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM app_users)",
      ).bind(ownerId, email, credentials.password_hash, credentials.password_salt).run();
      if (created.success === false || Number(created.meta?.changes ?? 0) !== 1) {
        return jsonResponse({ ok: false, error: "OWNER_ALREADY_ACTIVATED" }, 409);
      }
      stage = "FIRST_OWNER_SESSION_CREATE";
      const session = await createSession(db, ownerId);
      return jsonResponse(
        { ok: true, user: { id: ownerId, email }, expiresAt: session.expiresAt },
        201,
        { "Set-Cookie": session.cookie },
      );
    }
    if (!existing) {
      return jsonResponse({ ok: false, error: "OWNER_ACCOUNT_NOT_FOUND" }, 409);
    }
    if (existing.disabled) return jsonResponse({ ok: false, error: "ACCOUNT_DISABLED" }, 403);

    // The setup secret is only a one-time activation factor. Persist a PBKDF2
    // password hash so normal sign-in never depends on the Cloudflare secret.
    const hasLegacyMarker =
      existing.password_hash === OWNER_KEY_AUTH_MARKER &&
      existing.password_salt === OWNER_KEY_AUTH_MARKER;
    const isUninitialized = !existing.password_hash && !existing.password_salt;
    if (!hasLegacyMarker && !isUninitialized) {
      return jsonResponse({ ok: false, error: "OWNER_ALREADY_ACTIVATED" }, 409);
    }

    stage = "PASSWORD_HASH_SAVE";
    const credentials = await hashPassword(password);
    const update = await db.prepare(
      "UPDATE app_users SET password_hash = ?, password_salt = ?, updated_at = ? " +
      "WHERE id = ? AND ((password_hash = ? AND password_salt = ?) OR (password_hash = '' AND password_salt = ''))",
    ).bind(
      credentials.password_hash,
      credentials.password_salt,
      new Date().toISOString(),
      existing.id,
      OWNER_KEY_AUTH_MARKER,
      OWNER_KEY_AUTH_MARKER,
    ).run();
    if (update.success === false || Number(update.meta?.changes ?? 0) !== 1) {
      return jsonResponse({ ok: false, error: "OWNER_ALREADY_ACTIVATED" }, 409);
    }

    // Retire any session issued by the legacy setup-key-only login before
    // granting the first password-backed session.
    stage = "LEGACY_SESSION_EXPIRY";
    const now = new Date().toISOString();
    const expired = await db.prepare(
      "UPDATE app_sessions SET expires_at = ? WHERE user_id = ? AND expires_at > ?",
    ).bind(now, existing.id, now).run();
    if (expired.success === false) {
      return jsonResponse({ ok: false, error: "OWNER_SESSION_ROTATION_FAILED" }, 503);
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
