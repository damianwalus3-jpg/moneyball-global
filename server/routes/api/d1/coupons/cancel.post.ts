import { defineHandler } from "nitro";
import { isD1PendingSettlementStatus } from "../../../../utils/d1-results-settlement";
import {
  isOfficialD1CouponFinanceSource,
  isD1CancelledCouponStatus,
  buildD1CouponStakeInsertSql,
  buildD1CouponReturnUpsertSql,
} from "../../../../utils/d1-coupon-finance";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../../utils/d1-auth";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const body = await parseJson<Record<string, unknown>>(request);
  const couponId = body?.["coupon_id"];
  if (typeof couponId !== "string" || !UUID_PATTERN.test(couponId)) {
    return jsonResponse({ ok: false, error: "INVALID_COUPON_ID" }, 400);
  }

  try {
    const coupon = await db.prepare(
      "SELECT id, owner_id, name, status, stake, source_class FROM coupons WHERE id = ? AND owner_id = ? LIMIT 1",
    ).bind(couponId, user.id).first<{
      id: string;
      owner_id: string;
      name: string | null;
      status: string;
      stake: number | null;
      source_class: string | null;
    }>();

    if (!coupon) return jsonResponse({ ok: false, error: "COUPON_NOT_FOUND" }, 404);
    if (isD1CancelledCouponStatus(coupon.status)) {
      if (isOfficialD1CouponFinanceSource(coupon.source_class)) {
        const now = new Date().toISOString();
        const repair = await db.batch([
          db.prepare(buildD1CouponStakeInsertSql()).bind(
            crypto.randomUUID(), now, "Stawka kuponu " + (coupon.name ?? "MONEYBALL"),
            couponId, user.id, coupon.status,
          ),
          db.prepare(buildD1CouponReturnUpsertSql()).bind(
            crypto.randomUUID(), Number(coupon.stake ?? 0), now,
            "Zwrot anulowanego kuponu: " + (coupon.name ?? "MONEYBALL"),
            couponId, user.id, coupon.status,
          ),
          db.prepare(
            "WITH ledger AS (" +
              " SELECT id, ROUND(SUM(CASE " +
              " WHEN transaction_type IN ('deposit','return') THEN ABS(amount) " +
              " WHEN transaction_type = 'adjustment' THEN amount ELSE -ABS(amount) END) " +
              " OVER (ORDER BY occurred_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), 2) AS running_balance " +
              " FROM bankroll_transactions WHERE owner_id = ?" +
              ") UPDATE bankroll_transactions SET balance_after = " +
              "(SELECT running_balance FROM ledger WHERE ledger.id = bankroll_transactions.id) WHERE owner_id = ?",
          ).bind(user.id, user.id),
        ]);
        if (repair.some(result => !result.success)) {
          return jsonResponse({ ok: false, error: "COUPON_CANCEL_FAILED" }, 503);
        }
      }
      const [currentBalance, existingRefund] = await Promise.all([
        db.prepare(
          "SELECT balance_after FROM bankroll_transactions WHERE owner_id = ? ORDER BY occurred_at DESC, id DESC LIMIT 1",
        ).bind(user.id).first<{ balance_after: number | null }>(),
        db.prepare(
          "SELECT amount FROM bankroll_transactions WHERE owner_id = ? AND coupon_id = ? AND transaction_type = 'return' LIMIT 1",
        ).bind(user.id, couponId).first<{ amount: number }>(),
      ]);
      return jsonResponse({
        ok: true,
        coupon_id: couponId,
        status: "cancelled",
        refund: isOfficialD1CouponFinanceSource(coupon.source_class) ? Number(existingRefund?.amount ?? 0) : 0,
        balance: currentBalance?.balance_after ?? null,
        idempotent_replay: true,
      });
    }
    if (!isD1PendingSettlementStatus(coupon.status)) {
      return jsonResponse({ ok: false, error: "ONLY_PENDING_COUPONS_CAN_BE_CANCELLED" }, 409);
    }

    const now = new Date().toISOString();
    const statements = [
      db.prepare(
        "UPDATE coupons SET status = 'cancelled', settled_at = ? WHERE id = ? AND owner_id = ? AND status = ?",
      ).bind(now, couponId, user.id, coupon.status),
      db.prepare(
        "UPDATE coupon_legs SET status = 'void', result_status = 'void' " +
          "WHERE owner_id = ? AND coupon_id = ? AND status <> 'void' " +
          "AND EXISTS (SELECT 1 FROM coupons c WHERE c.id = ? AND c.owner_id = ? AND c.status = 'cancelled')",
      ).bind(user.id, couponId, couponId, user.id),
    ];

    // Outcome-only PAPER cancellation ends tracking, not a financial bet.
    // Do not insert stake/refund rows or even recalculate bankroll balances.
    if (isOfficialD1CouponFinanceSource(coupon.source_class)) {
      statements.push(
        db.prepare(buildD1CouponStakeInsertSql()).bind(
          crypto.randomUUID(), now, "Stawka kuponu " + (coupon.name ?? "MONEYBALL"),
          couponId, user.id, "cancelled",
        ),
        db.prepare(buildD1CouponReturnUpsertSql()).bind(
          crypto.randomUUID(), Number(coupon.stake ?? 0), now,
          "Zwrot anulowanego kuponu: " + (coupon.name ?? "MONEYBALL"),
          couponId, user.id, "cancelled",
        ),
        db.prepare(
          "WITH ledger AS (" +
            " SELECT id, ROUND(SUM(CASE " +
            "   WHEN transaction_type IN ('deposit','return') THEN ABS(amount) " +
            "   WHEN transaction_type = 'adjustment' THEN amount " +
            "   ELSE -ABS(amount) END) OVER (ORDER BY occurred_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), 2) AS running_balance " +
            " FROM bankroll_transactions WHERE owner_id = ?" +
            ") UPDATE bankroll_transactions " +
            "SET balance_after = (SELECT running_balance FROM ledger WHERE ledger.id = bankroll_transactions.id) " +
            "WHERE owner_id = ? " +
            "AND EXISTS (SELECT 1 FROM coupons c WHERE c.id = ? AND c.owner_id = ? AND c.status = 'cancelled')",
        ).bind(user.id, user.id, couponId, user.id),
      );
    }
    const results = await db.batch(statements);

    if (results.some((result) => !result.success)) {
      return jsonResponse({ ok: false, error: "COUPON_CANCEL_FAILED" }, 503);
    }

    const [currentCoupon, refund, balance] = await Promise.all([
      db.prepare(
        "SELECT status FROM coupons WHERE id = ? AND owner_id = ? LIMIT 1",
      ).bind(couponId, user.id).first<{ status: string }>(),
      db.prepare(
        "SELECT amount FROM bankroll_transactions WHERE owner_id = ? AND coupon_id = ? AND transaction_type = 'return' ORDER BY occurred_at DESC, id DESC LIMIT 1",
      ).bind(user.id, couponId).first<{ amount: number }>(),
      db.prepare(
        "SELECT balance_after FROM bankroll_transactions WHERE owner_id = ? ORDER BY occurred_at DESC, id DESC LIMIT 1",
      ).bind(user.id).first<{ balance_after: number | null }>(),
    ]);

    if (currentCoupon?.status !== "cancelled") {
      return jsonResponse({
        ok: false,
        error: "COUPON_STATE_CHANGED",
        current_status: currentCoupon?.status ?? null,
      }, 409);
    }

    return jsonResponse({
      ok: true,
      coupon_id: couponId,
      status: "cancelled",
      refund: isOfficialD1CouponFinanceSource(coupon.source_class) ? Number(refund?.amount ?? 0) : 0,
      balance: balance?.balance_after ?? null,
      idempotent_replay: Number(results[0]?.meta?.changes ?? 0) === 0,
    });
  } catch {
    return jsonResponse({ ok: false, error: "COUPON_CANCEL_FAILED" }, 503);
  }
});
