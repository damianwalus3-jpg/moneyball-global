import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import { fetchEligibleD1Matches } from "../../../../utils/d1-dashboard";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  try {
    const matches = await fetchEligibleD1Matches(db, user.id);
    return jsonResponse({ ok: true, matches });
  } catch (error) {
    console.error("[d1-prediction-matches] failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "PREDICTION_MATCHES_QUERY_FAILED" }, 503);
  }
});
