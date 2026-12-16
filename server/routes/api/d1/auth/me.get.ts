import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
    return jsonResponse({ ok: true, user });
  } catch {
    return jsonResponse({ ok: false, error: "SESSION_LOOKUP_FAILED" }, 503);
  }
});
