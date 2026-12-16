import { defineHandler } from "nitro";
import { getD1Environment, jsonResponse, readCookie, sha256, validOrigin } from "../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "ORIGIN_NOT_ALLOWED" }, 403);
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  const token = readCookie(request, "moneyball_d1_session");
  if (token) {
    try {
      await db.prepare("DELETE FROM app_sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    } catch {
      return jsonResponse({ ok: false, error: "SESSION_REVOKE_FAILED" }, 503);
    }
  }

  return jsonResponse(
    { ok: true },
    200,
    { "Set-Cookie": "moneyball_d1_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" },
  );
});
