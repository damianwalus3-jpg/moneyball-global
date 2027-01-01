import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
} from "../../../utils/d1-auth";

const MAX_VERIFICATION_COUPONS = 20;
const MAX_VERIFICATION_LEGS = 501;

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const rawIds = new URL(request.url).searchParams.get("ids") ?? "";
    const couponIds = [...new Set(rawIds.split(",").map((id) => id.trim()).filter(Boolean))];
    if (!couponIds.length || couponIds.length > MAX_VERIFICATION_COUPONS ||
        couponIds.some((id) => id.length > 100)) {
      return jsonResponse({ ok: false, error: "INVALID_COUPON_IDS" }, 400);
    }

    const placeholders = couponIds.map(() => "?").join(",");
    const coupons = await db.prepare(
      "SELECT id,source_class,stake,combined_odds,potential_return " +
      "FROM coupons WHERE owner_id = ? AND id IN (" + placeholders + ")",
    ).bind(user.id, ...couponIds).all<Record<string, unknown>>();

    const legs = await db.prepare(
      "SELECT coupon_id,prediction_id,odds FROM coupon_legs " +
      "WHERE owner_id = ? AND coupon_id IN (" + placeholders + ") " +
      "ORDER BY coupon_id ASC,leg_number ASC LIMIT " + MAX_VERIFICATION_LEGS,
    ).bind(user.id, ...couponIds).all<Record<string, unknown>>();

    if ((legs.results ?? []).length >= MAX_VERIFICATION_LEGS) {
      return jsonResponse({ ok: false, error: "COUPON_VERIFICATION_CONTEXT_TOO_LARGE" }, 503);
    }

    return jsonResponse({
      ok: true,
      coupons: coupons.results ?? [],
      legs: legs.results ?? [],
    });
  } catch (error) {
    console.error("[coupon-batch-verification] request failed", {
      error_name: error instanceof Error ? error.name : "UNKNOWN",
    });
    return jsonResponse({
      ok: false,
      error: "COUPON_BATCH_VERIFICATION_FAILED",
    }, 503);
  }
});
