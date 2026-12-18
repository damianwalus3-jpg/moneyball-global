import { defineHandler } from "nitro";
import {
  allowAuthAttempt,
  createSession,
  getD1Environment,
  hashPassword,
  jsonResponse,
  parseJson,
  validOrigin,
  verifyPassword,
  OWNER_KEY_AUTH_MARKER,
} from "../../../../utils/d1-auth";
import { verifySupabaseAccessToken } from "../../../../utils/supabase-auth-bridge";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "ORIGIN_NOT_ALLOWED" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  const body = await parseJson<Record<string, unknown>>(request);
  const emailValue = body?.["email"];
  const passwordValue = body?.["password"];
  const tokenValue = body?.["accessToken"];
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";
  const password = typeof passwordValue === "string" ? passwordValue : "";
  const accessToken = typeof tokenValue === "string" ? tokenValue : "";

  if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 12 || password.length > 128 ||
      accessToken.length < 20 || accessToken.length > 8192) {
    return jsonResponse({ ok: false, error: "INVALID_CREDENTIALS" }, 400);
  }

  try {
    if (!(await allowAuthAttempt(db, request, email, 8))) {
      return jsonResponse({ ok: false, error: "TOO_MANY_LOGIN_ATTEMPTS" }, 429, { "Retry-After": "600" });
    }
  } catch {
    return jsonResponse({ ok: false, error: "AUTHENTICATION_UNAVAILABLE" }, 503);
  }

  // Verify the access token with the fixed original Supabase Auth project.
  // Never trust a client-decoded JWT or accept an arbitrary verification URL.
  const identity = await verifySupabaseAccessToken(accessToken);
  if (!identity || identity.id.length > 128 || identity.email.toLowerCase() !== email) {
    return jsonResponse({ ok: false, error: "LEGACY_CREDENTIALS_NOT_CONFIRMED" }, 401);
  }

  try {
    const owner = await db.prepare(
      "SELECT id, email, disabled, password_hash, password_salt FROM app_users WHERE email = ? COLLATE NOCASE LIMIT 1",
    ).bind(email).first<{
      id: string;
      email: string;
      disabled: number;
      password_hash: string;
      password_salt: string;
    }>();

    if (!owner || owner.id !== identity.id) {
      return jsonResponse({ ok: false, error: "OWNER_ACCOUNT_NOT_FOUND" }, 404);
    }
    if (owner.disabled) return jsonResponse({ ok: false, error: "ACCOUNT_DISABLED" }, 403);

    const hasLegacyMarker =
      owner.password_hash === OWNER_KEY_AUTH_MARKER &&
      owner.password_salt === OWNER_KEY_AUTH_MARKER;
    const isUninitialized = !owner.password_hash && !owner.password_salt;

    if (hasLegacyMarker || isUninitialized) {
      const credentials = await hashPassword(password);
      const updated = await db.prepare(
        "UPDATE app_users SET password_hash = ?, password_salt = ?, updated_at = ? " +
        "WHERE id = ? AND disabled = 0 AND (" +
        "(password_hash = ? AND password_salt = ?) OR " +
        "(COALESCE(password_hash, '') = '' AND COALESCE(password_salt, '') = '')" +
        ")",
      ).bind(
        credentials.password_hash,
        credentials.password_salt,
        new Date().toISOString(),
        owner.id,
        OWNER_KEY_AUTH_MARKER,
        OWNER_KEY_AUTH_MARKER,
      ).run();

      if (updated.success === false) {
        return jsonResponse({ ok: false, error: "PASSWORD_MIGRATION_FAILED" }, 503);
      }
      if (Number(updated.meta?.changes ?? 0) !== 1) {
        // A concurrent activation may have won. Accept it only if the submitted
        // password is exactly the password now stored; never overwrite it.
        const current = await db.prepare(
          "SELECT password_hash, password_salt FROM app_users WHERE id = ? LIMIT 1",
        ).bind(owner.id).first<{ password_hash: string; password_salt: string }>();
        if (!current || !(await verifyPassword(password, current.password_hash, current.password_salt))) {
          return jsonResponse({ ok: false, error: "D1_PASSWORD_ALREADY_SET" }, 409);
        }
      }
    } else if (!(await verifyPassword(password, owner.password_hash, owner.password_salt))) {
      return jsonResponse({ ok: false, error: "D1_PASSWORD_ALREADY_SET" }, 409);
    }

    // Keep existing sessions alive so the first phone is not signed out.
    // The old password is now stored only as a salted PBKDF2-SHA256 hash in D1.
    const session = await createSession(db, owner.id);
    return jsonResponse(
      { ok: true, user: { id: owner.id, email: owner.email }, expiresAt: session.expiresAt },
      200,
      { "Set-Cookie": session.cookie },
    );
  } catch (error) {
    console.error("Moneyball Supabase-to-D1 password bridge failed", error instanceof Error ? error.name : "UnknownError");
    return jsonResponse({ ok: false, error: "PASSWORD_MIGRATION_FAILED" }, 503);
  }
});
