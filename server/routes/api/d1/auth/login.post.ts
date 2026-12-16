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
  const emailValue = body?.["email"];
  const keyValue = body?.["setupCode"];
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";
  const suppliedKey = typeof keyValue === "string" ? keyValue : "";
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return jsonResponse({ ok: false, error: "INVALID_CREDENTIALS" }, 400);
  }

  try {
    if (!(await allowAuthAttempt(db, request, email, 8))) {
      return jsonResponse({ ok: false, error: "TOO_MANY_LOGIN_ATTEMPTS" }, 429, { "Retry-After": "600" });
    }
  } catch {
    return jsonResponse({ ok: false, error: "AUTHENTICATION_UNAVAILABLE" }, 503);
  }

  if (!constantTimeEqual(suppliedKey, accessKey)) {
    return jsonResponse({ ok: false, error: "INVALID_CREDENTIALS" }, 401);
  }

  try {
    const user = await db.prepare(
      "SELECT id, email, password_hash, password_salt, disabled FROM app_users WHERE email = ? COLLATE NOCASE LIMIT 1",
    ).bind(email).first<{
      id: string;
      email: string;
      password_hash: string;
      password_salt: string;
      disabled: number;
    }>();

    if (!user || user.disabled ||
        user.password_hash !== OWNER_KEY_AUTH_MARKER ||
        user.password_salt !== OWNER_KEY_AUTH_MARKER) {
      return jsonResponse({ ok: false, error: "INVALID_CREDENTIALS" }, 401);
    }

    const session = await createSession(db, user.id);
    return jsonResponse(
      { ok: true, user: { id: user.id, email: user.email }, expiresAt: session.expiresAt },
      200,
      { "Set-Cookie": session.cookie },
    );
  } catch {
    return jsonResponse({ ok: false, error: "AUTHENTICATION_UNAVAILABLE" }, 503);
  }
});
