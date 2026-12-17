import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../../utils/d1-auth";
import { calculateD1CouponFinance } from "../../../../utils/d1-coupon-finance";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface CouponRow {
  id: string;
  owner_id: string;
  name: string | null;
  status: string;
  coupon_type: string;
  stake: number | null;
  target_legs: number;
  combined_odds: number | null;
  total_odds: number | null;
  potential_return: number | null;
  source_class: string | null;
}

interface LegRow {
  id: string;
  status: string;
  odds: number | null;
}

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
      "SELECT id, owner_id, name, status, coupon_type, stake, target_legs, combined_odds, total_odds, potential_return, source_class " +
      "FROM coupons WHERE id = ? AND owner_id = ? LIMIT 1",
    ).bind(couponId, user.id).first<CouponRow>();

    if (!coupon) return jsonResponse({ ok: false, error: "COUPON_NOT_FOUND" }, 404);
    if (coupon.status === "cancelled") {
      return jsonResponse({ ok: false, error: "CANCELLED_COUPON_CANNOT_BE_RECONCILED" }, 409);
    }

    const legResult = await db.prepare(
      "SELECT id, status, odds FROM coupon_legs WHERE owner_id = ? AND coupon_id = ? ORDER BY leg_number, id",
    ).bind(user.id, couponId).all<LegRow>();

    const finance = calculateD1CouponFinance({
      stake: coupon.stake,
      target_legs: coupon.target_legs,
      coupon_type: coupon.coupon_type,
      legs: legResult.results ?? [],
    });

    const now = new Date().toISOString();
    const isOfficial = (coupon.source_class ?? "UNCLASSIFIED") !== "PAPER";
    const statements = [
      db.prepare(
        "UPDATE coupons SET status = ?, " +
          "combined_odds = COALESCE(?, combined_odds), " +
          "total_odds = COALESCE(?, total_odds), " +
          "potential_return = COALESCE(?, potential_return), " +
          "settled_at = CASE WHEN ? = 'pending' THEN NULL ELSE COALESCE(settled_at, ?) END " +
          "WHERE id = ? AND owner_id = ? AND status = ?",
      ).bind(
        finance.status,
        finance.odds,
        finance.odds,
        finance.potential_return,
        finance.status,
        now,
        couponId,
        user.id,
        coupon.status,
      ),
    ];

    if (isOfficial && Number(coupon.stake ?? 0) > 0) {
      statements.push(db.prepare(
        "INSERT OR IGNORE INTO bankroll_transactions " +
          "(id, owner_id, transaction_type, amount, balance_after, coupon_id, occurred_at, note, type) " +
          "SELECT ?, c.owner_id, 'stake', ?, NULL, c.id, ?, ?, 'stake' " +
          "FROM coupons c WHERE c.id = ? AND c.owner_id = ? AND c.status = ?",
      ).bind(
        crypto.randomUUID(),
        Number(coupon.stake),
        now,
        "Stawka kuponu " + (coupon.name ?? "MONEYBALL"),
        couponId,
        user.id,
        finance.status,
      ));
    }

    if (isOfficial) {
      if (finance.payout == null) {
        statements.push(db.prepare(
          "DELETE FROM bankroll_transactions WHERE owner_id = ? AND coupon_id = ? AND transaction_type = 'return' " +
            "AND EXISTS (SELECT 1 FROM coupons c WHERE c.id = ? AND c.owner_id = ? AND c.status = ?)",
        ).bind(user.id, couponId, couponId, user.id, finance.status));
      } else {
        statements.push(db.prepare(
          "INSERT INTO bankroll_transactions " +
            "(id, owner_id, transaction_type, amount, balance_after, coupon_id, occurred_at, note, type) " +
            "SELECT ?, c.owner_id, 'return', ?, NULL, c.id, ?, ?, 'payout' " +
            "FROM coupons c WHERE c.id = ? AND c.owner_id = ? AND c.status = ? " +
            "ON CONFLICT(coupon_id) WHERE coupon_id IS NOT NULL AND transaction_type = 'return' " +
            "DO UPDATE SET amount = excluded.amount, occurred_at = excluded.occurred_at, note = excluded.note",
        ).bind(
          crypto.randomUUID(),
          finance.payout,
          now,
          "Automatyczne rozliczenie MONEYBALL: " + (coupon.name ?? "kupon"),
          couponId,
          user.id,
          finance.status,
        ));
      }

      statements.push(db.prepare(
        "WITH ledger AS (" +
          " SELECT id, ROUND(SUM(CASE " +
          "   WHEN transaction_type IN ('deposit','return') THEN ABS(amount) " +
          "   WHEN transaction_type = 'adjustment' THEN amount " +
          "   ELSE -ABS(amount) END) OVER (ORDER BY occurred_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), 2) AS running_balance " +
          " FROM bankroll_transactions WHERE owner_id = ?" +
          ") UPDATE bankroll_transactions " +
          "SET balance_after = (SELECT running_balance FROM ledger WHERE ledger.id = bankroll_transactions.id) " +
          "WHERE owner_id = ? " +
            "AND EXISTS (SELECT 1 FROM coupons c WHERE c.id = ? AND c.owner_id = ? AND c.status = ?)",
      ).bind(user.id, user.id, couponId, user.id, finance.status));
    }

    const result = await db.batch(statements);
    if (result.some((entry) => !entry.success)) {
      return jsonResponse({ ok: false, error: "COUPON_RECONCILIATION_FAILED" }, 503);
    }

    const [currentCoupon, balance, refund] = await Promise.all([
      db.prepare(
        "SELECT status FROM coupons WHERE id = ? AND owner_id = ? LIMIT 1",
      ).bind(couponId, user.id).first<{ status: string }>(),
      db.prepare(
        "SELECT balance_after FROM bankroll_transactions WHERE owner_id = ? ORDER BY occurred_at DESC, id DESC LIMIT 1",
      ).bind(user.id).first<{ balance_after: number | null }>(),
      db.prepare(
        "SELECT amount FROM bankroll_transactions WHERE owner_id = ? AND coupon_id = ? AND transaction_type = 'return' LIMIT 1",
      ).bind(user.id, couponId).first<{ amount: number }>(),
    ]);

    if (currentCoupon?.status !== finance.status) {
      return jsonResponse({
        ok: false,
        error: "COUPON_STATE_CHANGED",
        current_status: currentCoupon?.status ?? null,
      }, 409);
    }

    return jsonResponse({
      ok: true,
      coupon_id: couponId,
      status: currentCoupon.status,
      legs: finance.legs,
      pending_legs: finance.pending_legs,
      odds: finance.odds ?? coupon.combined_odds ?? coupon.total_odds,
      potential_return: finance.potential_return ?? coupon.potential_return,
      payout: isOfficial ? (refund?.amount ?? null) : null,
      balance: balance?.balance_after ?? null,
      official_finance: isOfficial,
    });
  } catch {
    return jsonResponse({ ok: false, error: "COUPON_RECONCILIATION_FAILED" }, 503);
  }
});
