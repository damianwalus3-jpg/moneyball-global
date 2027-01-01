import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../../utils/d1-auth";

const CONFIRMATION = "DELETE_JACKPOT_HISTORY_AND_RESET_PRIME";
const JACKPOT_FILTER = "UPPER(TRIM(COALESCE(coupon_type, ''))) = 'JACKPOT'";

function count(value: unknown): number {
  return Math.max(0, Number(value ?? 0) || 0);
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const body = await parseJson<Record<string, unknown>>(request);
  if (body?.["confirmation"] !== CONFIRMATION) {
    return jsonResponse({ ok: false, error: "JACKPOT_CLEANUP_CONFIRMATION_REQUIRED" }, 400);
  }

  try {
    // All operations are owner-scoped and run in one D1 batch transaction.
    // Coupon legs cascade; wallet rows are detached, never deleted or repriced.
    const statements = [
      db.prepare(
        "SELECT COUNT(*) AS coupons, " +
          "COALESCE(SUM((SELECT COUNT(*) FROM coupon_legs l " +
            "WHERE l.owner_id = c.owner_id AND l.coupon_id = c.id)), 0) AS legs, " +
          "COALESCE(SUM((SELECT COUNT(*) FROM moneyball_jackpot_entries j " +
            "WHERE j.owner_id = c.owner_id AND j.coupon_id = c.id)), 0) AS registry_entries, " +
          "COALESCE(SUM((SELECT COUNT(*) FROM bankroll_transactions b " +
            "WHERE b.owner_id = c.owner_id AND b.coupon_id = c.id)), 0) AS linked_ledger_rows " +
          "FROM coupons c WHERE c.owner_id = ? AND " + JACKPOT_FILTER,
      ).bind(user.id),
      db.prepare(
        "SELECT COUNT(*) AS receipts FROM moneyball_coupon_requests " +
          "WHERE owner_id = ? AND length(request_id) = 36 " +
          "AND substr(request_id, 1, 24) = '00000000-0000-4000-8000-' " +
          "AND substr(request_id, 33, 1) IN ('1', '2') " +
          "AND substr(request_id, 34, 2) BETWEEN '00' AND '98' " +
          "AND substr(request_id, 36, 1) = '3'",
      ).bind(user.id),
      db.prepare(
        "UPDATE bankroll_transactions SET coupon_id = NULL " +
          "WHERE owner_id = ? AND coupon_id IN (" +
          "SELECT id FROM coupons WHERE owner_id = ? AND " + JACKPOT_FILTER + ")",
      ).bind(user.id, user.id),
      db.prepare(
        "DELETE FROM moneyball_jackpot_entries WHERE owner_id = ? AND coupon_id IN (" +
          "SELECT id FROM coupons WHERE owner_id = ? AND " + JACKPOT_FILTER + ")",
      ).bind(user.id, user.id),
      db.prepare(
        "DELETE FROM coupons WHERE owner_id = ? AND " + JACKPOT_FILTER,
      ).bind(user.id),
      db.prepare(
        "DELETE FROM moneyball_coupon_requests WHERE owner_id = ? AND length(request_id) = 36 " +
          "AND substr(request_id, 1, 24) = '00000000-0000-4000-8000-' " +
          "AND substr(request_id, 33, 1) IN ('1', '2') " +
          "AND substr(request_id, 34, 2) BETWEEN '00' AND '98' " +
          "AND substr(request_id, 36, 1) = '3'",
      ).bind(user.id),
    ];

    const stepNames = [
      "read_jackpot_preview",
      "read_idempotency_preview",
      "detach_bankroll_links",
      "delete_jackpot_registry",
      "delete_jackpot_coupons",
      "delete_jackpot_idempotency_receipts",
    ] as const;
    let activeStep = "execute_atomic_cleanup_batch";
    let results;
    try {
      results = await db.batch(statements);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error("JACKPOT_HISTORY_CLEANUP_D1_BATCH_FAILED", {
        step: activeStep,
        detail: detail.slice(0, 500),
      });
      return jsonResponse({
        ok: false,
        error: "JACKPOT_HISTORY_CLEANUP_FAILED",
        diagnostic_stage: activeStep,
        diagnostic_code: detail.slice(0, 240),
        transaction_rolled_back: true,
      }, 503);
    }
    const failedIndex = results.findIndex((result) => result?.success !== true);
    if (results.length !== statements.length || failedIndex >= 0) {
      const failedStep = failedIndex >= 0 ? stepNames[failedIndex] ?? "unknown_batch_step" : "batch_result_count";
      const detail = failedIndex >= 0
        ? String(results[failedIndex]?.error ?? "D1 returned success=false")
        : `Expected ${statements.length} results, received ${results.length}`;
      console.error("JACKPOT_HISTORY_CLEANUP_D1_STATEMENT_FAILED", {
        step: failedStep,
        detail: detail.slice(0, 500),
      });
      return jsonResponse({
        ok: false,
        error: "JACKPOT_HISTORY_CLEANUP_FAILED",
        diagnostic_stage: failedStep,
        diagnostic_code: detail.slice(0, 240),
        transaction_rolled_back: true,
      }, 503);
    }

    const preview = results[0]?.results?.[0] ?? {};
    const receiptPreview = results[1]?.results?.[0] ?? {};
    activeStep = "verify_no_jackpot_coupons_remain";
    const remaining = await db.prepare(
      "SELECT COUNT(*) AS coupons FROM coupons WHERE owner_id = ? AND " + JACKPOT_FILTER,
    ).bind(user.id).first<Record<string, unknown>>();
    const remainingCoupons = count(remaining?.["coupons"]);
    if (remainingCoupons !== 0) {
      return jsonResponse({
        ok: false,
        error: "JACKPOT_HISTORY_CLEANUP_VERIFICATION_FAILED",
        remaining_coupons: remainingCoupons,
      }, 503);
    }

    return jsonResponse({
      ok: true,
      deleted_coupons: count(results[4]?.meta?.changes),
      deleted_coupon_legs: count(preview["legs"]),
      jackpot_entries_deleted: count(results[3]?.meta?.changes),
      bankroll_transactions_detached: count(results[2]?.meta?.changes),
      idempotency_receipts_deleted: count(results[5]?.meta?.changes),
      previous_coupon_count: count(preview["coupons"]),
      previous_registry_entry_count: count(preview["registry_entries"]),
      previous_linked_ledger_rows: count(preview["linked_ledger_rows"]),
      previous_idempotency_receipts: count(receiptPreview["receipts"]),
      bankroll_amounts_changed: false,
      bankroll_balances_changed: false,
      predictions_and_match_results_deleted: false,
      other_coupon_types_deleted: false,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("JACKPOT_HISTORY_CLEANUP_UNEXPECTED_FAILURE", detail.slice(0, 500));
    return jsonResponse({
      ok: false,
      error: "JACKPOT_HISTORY_CLEANUP_FAILED",
      diagnostic_stage: "unexpected_cleanup_failure",
      diagnostic_code: detail.slice(0, 240),
    }, 503);
  }
});
