import { defineHandler } from "nitro";
import {
  allowAuthAttempt,
  createSession,
  getD1Environment,
  jsonResponse,
  parseJson,
  validOrigin,
  verifyPassword,
  hashPassword,
  OWNER_KEY_AUTH_MARKER,
} from "../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "ORIGIN_NOT_ALLOWED" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  const body = await parseJson<Record<string, unknown>>(request);
  const emailValue = body?.["email"];
  const passwordValue = body?.["password"];
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";
  const password = typeof passwordValue === "string" ? passwordValue : "";

  if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 12 || password.length > 128) {
    return jsonResponse({ ok: false, error: "INVALID_CREDENTIALS" }, 400);
  }

  try {
    if (!(await allowAuthAttempt(db, request, email, 8))) {
      return jsonResponse({ ok: false, error: "TOO_MANY_LOGIN_ATTEMPTS" }, 429, { "Retry-After": "600" });
    }
  } catch (error) {
    const errorName = error instanceof Error ? error.name : "UnknownError";
    const errorDetail = error instanceof Error
      ? error.message.replace(/[\\r\\n]+/g, " ").slice(0, 180)
      : "Unknown D1 rate-limit error";
    console.error("[d1-auth-login] rate_limit_check_failed", errorName, errorDetail);
    return jsonResponse({ ok: false, error: "AUTH_RATE_LIMIT_UNAVAILABLE" }, 503);
  }

  let user: {
    id: string;
    email: string;
    password_hash: string;
    password_salt: string;
    disabled: number;
  } | null;
  try {
    user = await db.prepare(
      "SELECT id, email, password_hash, password_salt, disabled FROM app_users WHERE email = ? COLLATE NOCASE LIMIT 1",
    ).bind(email).first<{
      id: string;
      email: string;
      password_hash: string;
      password_salt: string;
      disabled: number;
    }>();
  } catch (error) {
    console.error("[d1-auth-login] account_lookup_failed", error instanceof Error ? error.name : "UnknownError");
    return jsonResponse({ ok: false, error: "AUTH_ACCOUNT_LOOKUP_FAILED" }, 503);
  }

  const isEphemeralProbe = /^moneyball-session-probe-\d+-\d+@invalid\.example$/.test(email);
  if (!user || user.disabled) {
    return jsonResponse({
      ok: false,
      error: isEphemeralProbe ? "SYNTHETIC_PROBE_OWNER_NOT_FOUND" : "INVALID_CREDENTIALS",
    }, 401);
  }

  if (user.password_hash === OWNER_KEY_AUTH_MARKER &&
      user.password_salt === OWNER_KEY_AUTH_MARKER) {
    return jsonResponse({ ok: false, error: "PASSWORD_SETUP_REQUIRED" }, 409);
  }

  if (!(await verifyPassword(password, user.password_hash, user.password_salt))) {
    if (isEphemeralProbe) {
      try {
        const workerDerived = await hashPassword(password, user.password_salt);
        const derivedMatchesStored = workerDerived.password_hash === user.password_hash;
        console.error("[d1-auth-login] synthetic_probe_crypto_diagnostic", JSON.stringify({
          derivedMatchesStored,
          storedHashLength: user.password_hash.length,
          workerHashLength: workerDerived.password_hash.length,
          saltLength: user.password_salt.length,
          passwordLength: password.length,
        }));
        return jsonResponse({
          ok: false,
          error: derivedMatchesStored
            ? "SYNTHETIC_PROBE_VERIFY_COMPARE_MISMATCH"
            : "SYNTHETIC_PROBE_WORKER_DERIVATION_MISMATCH",
          diagnostic: {
            derivedMatchesStored,
            storedHashLength: user.password_hash.length,
            workerHashLength: workerDerived.password_hash.length,
            saltLength: user.password_salt.length,
            passwordLength: password.length,
          },
        }, 401);
      } catch (error) {
        const errorName = error instanceof Error ? error.name : "UnknownError";
        const errorMessage = error instanceof Error ? error.message.slice(0, 180) : "Unknown crypto error";
        console.error("[d1-auth-login] synthetic_probe_crypto_diagnostic_failed", JSON.stringify({
          errorName,
          errorMessage,
        }));
        return jsonResponse({
          ok: false,
          error: "SYNTHETIC_PROBE_WORKER_DERIVATION_ERROR",
          diagnostic: { errorName, errorMessage },
        }, 401);
      }
    }
    return jsonResponse({ ok: false, error: "INVALID_CREDENTIALS" }, 401);
  }

  try {
    const session = await createSession(db, user.id);
    return jsonResponse(
      { ok: true, user: { id: user.id, email: user.email }, expiresAt: session.expiresAt },
      200,
      { "Set-Cookie": session.cookie },
    );
  } catch (error) {
    console.error("[d1-auth-login] session_create_failed", error instanceof Error ? error.name : "UnknownError");
    return jsonResponse({ ok: false, error: "AUTH_SESSION_CREATE_FAILED" }, 503);
  }
});
