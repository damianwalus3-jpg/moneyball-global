import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import { readD1GlobalCouponReadiness } from "../../../../utils/d1-global-coupon-readiness";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB;
  const oddsDb = env?.ODDS;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
    const readiness = await readD1GlobalCouponReadiness(db, oddsDb, user.id);
    return jsonResponse({
      ok: true,
      diagnostic_only: true,
      ...readiness,
    });
  } catch (error) {
    return jsonResponse({
      ok: false,
      error: "GLOBAL_COUPON_READINESS_UNAVAILABLE",
      message: error instanceof Error ? error.message.slice(0, 240) : "Nie udało się potwierdzić bramek GLOBAL.",
    }, 503);
  }
});
