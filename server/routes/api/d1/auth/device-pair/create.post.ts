import { defineHandler } from "nitro";
import {
  allowAuthAttempt,
  getD1Environment,
  getSessionUser,
  jsonResponse,
  randomDevicePairingCode,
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

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    if (!(await allowAuthAttempt(db, request, "device-pair-create:" + user.id, 3))) {
      return jsonResponse(
        { ok: false, error: "TOO_MANY_DEVICE_PAIR_CREATE_ATTEMPTS" },
        429,
        { "Retry-After": "600" },
      );
    }

    const code = randomDevicePairingCode();
    const now = new Date();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + 5 * 60 * 1000).toISOString();
    const codeHash = await sha256("moneyball-device-pair|" + user.id + "|" + code);

    // Keep only one live code per owner. The new row and previous-code invalidation
    // are committed together; the plaintext code is returned once and never stored.
    const results = await db.batch([
      db.prepare(
        "DELETE FROM moneyball_device_pairing_codes " +
        "WHERE expires_at <= ? OR (consumed_at IS NOT NULL AND created_at <= ?)",
      ).bind(createdAt, new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()),
      db.prepare(
        "UPDATE moneyball_device_pairing_codes SET expires_at = ? " +
        "WHERE user_id = ? AND consumed_at IS NULL AND expires_at > ?",
      ).bind(createdAt, user.id, createdAt),
      db.prepare(
        "INSERT INTO moneyball_device_pairing_codes " +
        "(id, user_id, code_hash, expires_at, created_at, consumed_at) VALUES (?, ?, ?, ?, ?, NULL)",
      ).bind(crypto.randomUUID(), user.id, codeHash, expiresAt, createdAt),
    ]);

    if (results.some((result) => result.success === false)) {
      return jsonResponse({ ok: false, error: "DEVICE_PAIRING_CREATE_FAILED" }, 503);
    }

    return jsonResponse({ ok: true, code, expiresAt }, 201);
  } catch (error) {
    console.error(
      "Moneyball D1 device pairing code creation failed",
      error instanceof Error ? error.name : "UnknownError",
    );
    return jsonResponse({ ok: false, error: "DEVICE_PAIRING_CREATE_FAILED" }, 503);
  }
});
