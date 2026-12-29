import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
} from "../../../utils/d1-auth";
import { loadD1CouponMarketCalibrationProfiles } from "../../../utils/d1-coupon-market-calibration";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  if (!env?.DB || !env.PREDICTIONS_A || !env.PREDICTIONS_B) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }

  const user = await getSessionUser(env.DB, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  try {
    const scope = new URL(request.url).searchParams.get("scope") === "global" ? "global" : "europe";
    const profiles = await loadD1CouponMarketCalibrationProfiles(
      env.DB,
      env.PREDICTIONS_A,
      env.PREDICTIONS_B,
      user.id,
      Date.now(),
      scope,
    );
    return jsonResponse({
      ok: true,
      scope,
      profiles,
      minimum_sample_size: 30,
      history_window_days: 365,
    });
  } catch (error) {
    console.error(
      "[d1-coupon-calibration] profile load failed",
      error instanceof Error ? error.message : String(error),
    );
    return jsonResponse({
      ok: false,
      error: "COUPON_CALIBRATION_UNAVAILABLE",
      message: "Nie udało się odczytać historii do kalibracji. Dla bezpieczeństwa generator nie pobierze typów bez profilu.",
    }, 503);
  }
});
