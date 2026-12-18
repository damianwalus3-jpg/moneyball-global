import { defineHandler } from "nitro";
import {
  COUPON_HISTORY_START_UTC,
} from "../../../../../src/lib/coupon-history-policy";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../../utils/d1-auth";

const CONFIRMATION = "CLEAR_COUPON_HISTORY_FROM_2026_12_17";

const DELETE_FILTER =
  "(created_at < ? OR UPPER(TRIM(COALESCE(coupon_type, ''))) NOT IN ('MAIN', 'MEGA', 'JACKPOT', 'TEST'))";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const body = await parseJson<Record<string, unknown>>(request);
  if (body?.["confirmation"] !== CONFIRMATION) {
    return jsonResponse({ ok: false, error: "CLEANUP_CONFIRMATION_REQUIRED" }, 400);
  }

  try {
    // One D1 batch keeps the owner-scoped preview, ledger detachment and coupon
    // deletion in a single transaction. Money amounts and ledger rows are kept.
    const results = await db.batch([
      db.prepare(
        "SELECT COUNT(*) AS total, " +
          "SUM(CASE WHEN created_at < ? THEN 1 ELSE 0 END) AS before_start, " +
          "SUM(CASE WHEN UPPER(TRIM(COALESCE(coupon_type, ''))) = 'EXTRA' THEN 1 ELSE 0 END) AS extra, " +
          "SUM(CASE WHEN UPPER(TRIM(COALESCE(coupon_type, ''))) NOT IN ('MAIN', 'MEGA', 'EXTRA', 'JACKPOT', 'TEST') THEN 1 ELSE 0 END) AS other, " +
          "SUM((SELECT COUNT(*) FROM coupon_legs l WHERE l.owner_id = c.owner_id AND l.coupon_id = c.id)) AS coupon_legs, " +
          "SUM((SELECT COUNT(*) FROM bankroll_transactions b WHERE b.owner_id = c.owner_id AND b.coupon_id = c.id)) AS ledger_links " +
          "FROM coupons c WHERE c.owner_id = ? AND " + DELETE_FILTER,
      ).bind(COUPON_HISTORY_START_UTC, user.id, COUPON_HISTORY_START_UTC),
      db.prepare(
        "UPDATE bankroll_transactions SET coupon_id = NULL " +
          "WHERE owner_id = ? AND coupon_id IN (" +
          "SELECT id FROM coupons WHERE owner_id = ? AND " + DELETE_FILTER +
          ")",
      ).bind(user.id, user.id, COUPON_HISTORY_START_UTC),
      db.prepare(
        "DELETE FROM coupons WHERE owner_id = ? AND " + DELETE_FILTER,
      ).bind(user.id, COUPON_HISTORY_START_UTC),
    ]);

    if (results.length !== 3 || results.some((result) => !result.success)) {
      return jsonResponse({ ok: false, error: "COUPON_HISTORY_CLEANUP_FAILED" }, 503);
    }

    const preview = results[0]?.results?.[0] ?? {};
    const asCount = (value: unknown) => Math.max(0, Number(value ?? 0) || 0);
    const deleted = asCount(results[2]?.meta?.changes);
    const transactionsDetached = asCount(results[1]?.meta?.changes);

    return jsonResponse({
      ok: true,
      history_start: "2026-12-17T00:00:00+01:00",
      deleted_coupons: deleted,
      before_start: asCount(preview["before_start"]),
      extra: asCount(preview["extra"]),
      other: asCount(preview["other"]),
      deleted_coupon_legs: asCount(preview["coupon_legs"]),
      bankroll_transactions_detached: transactionsDetached,
      bankroll_amounts_changed: false,
      predictions_and_match_results_deleted: false,
    });
  } catch {
    return jsonResponse({ ok: false, error: "COUPON_HISTORY_CLEANUP_FAILED" }, 503);
  }
});
