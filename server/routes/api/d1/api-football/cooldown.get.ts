import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
} from "../../../../utils/d1-auth";
import { readD1BrowserApiFootballCooldown } from "../../../../utils/d1-api-football-circuit-breaker";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const state = await readD1BrowserApiFootballCooldown(db, user.id);
  return jsonResponse({
    ok: true,
    blocked: state.blocked,
    blocked_until: state.blocked_until,
    source: state.source,
    failure_code: state.failure_code,
  });
});
