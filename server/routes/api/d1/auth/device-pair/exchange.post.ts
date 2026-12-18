import { defineHandler } from "nitro";
import {
  allowAuthAttempt,
  createSession,
  getD1Environment,
  jsonResponse,
  parseJson,
  sha256,
  validOrigin,
} from "../../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) {
    return jsonResponse({ ok: false, error: "ORIGIN_NOT_ALLOWED" }, 403);
  }

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  const body = await parseJson<Record<string, unknown>>(request);
  const emailValue = body?.["email"];
  const codeValue = body?.["pairingCode"];
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";
  const code = typeof codeValue === "string" ? codeValue.replace(/\s/g, "") : "";

  if (!/^\S+@\S+\.\S+$/.test(email) || !/^\d{8}$/.test(code)) {
    return jsonResponse({ ok: false, error: "INVALID_PAIRING_DETAILS" }, 400);
  }

  try {
    // Limit both the source device and repeated attempts against the same account.
    if (!(await allowAuthAttempt(db, request, "device-pair-exchange", 5)) ||
        !(await allowAuthAttempt(db, request, "device-pair-email:" + email, 5))) {
      return jsonResponse(
        { ok: false, error: "TOO_MANY_DEVICE_PAIR_ATTEMPTS" },
        429,
        { "Retry-After": "600" },
      );
    }

    const owner = await db.prepare(
      "SELECT id, email FROM app_users WHERE email = ? COLLATE NOCASE AND disabled = 0 LIMIT 1",
    ).bind(email).first<{ id: string; email: string }>();

    if (!owner) {
      return jsonResponse({ ok: false, error: "INVALID_OR_EXPIRED_PAIRING_CODE" }, 401);
    }

    const now = new Date().toISOString();
    const codeHash = await sha256("moneyball-device-pair|" + owner.id + "|" + code);

    // A single conditional UPDATE consumes the code. Concurrent/replayed requests
    // cannot both receive a session because only one update can match this row.
    const consumed = await db.prepare(
      "UPDATE moneyball_device_pairing_codes SET consumed_at = ? " +
      "WHERE user_id = ? AND code_hash = ? AND consumed_at IS NULL AND expires_at > ? " +
      "AND EXISTS (SELECT 1 FROM app_users WHERE app_users.id = moneyball_device_pairing_codes.user_id AND app_users.disabled = 0) " +
      "RETURNING user_id",
    ).bind(now, owner.id, codeHash, now).first<{ user_id: string }>();

    if (!consumed?.user_id || consumed.user_id !== owner.id) {
      // Failed guesses increment the active code's own counter across all source IPs.
      // The fifth wrong attempt consumes the code; a new code must then be issued
      // from the already-authenticated device.
      await db.prepare(
        "UPDATE moneyball_device_pairing_codes " +
        "SET attempts = attempts + 1, consumed_at = CASE WHEN attempts + 1 >= 5 THEN ? ELSE consumed_at END " +
        "WHERE user_id = ? AND consumed_at IS NULL AND expires_at > ?",
      ).bind(now, owner.id, now).run();
      return jsonResponse({ ok: false, error: "INVALID_OR_EXPIRED_PAIRING_CODE" }, 401);
    }

    const session = await createSession(db, owner.id);
    return jsonResponse(
      { ok: true, user: { id: owner.id, email: owner.email }, expiresAt: session.expiresAt },
      200,
      { "Set-Cookie": session.cookie },
    );
  } catch (error) {
    console.error(
      "Moneyball D1 device pairing exchange failed",
      error instanceof Error ? error.name : "UnknownError",
    );
    return jsonResponse({ ok: false, error: "DEVICE_PAIRING_UNAVAILABLE" }, 503);
  }
});
