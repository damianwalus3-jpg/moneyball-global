import { isD1PendingCouponLegStatus } from "./d1-results-settlement";

export type D1CouponStatus = "pending" | "won" | "lost" | "void";

export function isOfficialD1CouponFinanceSource(sourceClass: unknown): boolean {
  return String(sourceClass ?? "UNCLASSIFIED").trim().toUpperCase() !== "PAPER";
}

/** Legacy D1 data contains both British and US spellings for cancelled coupons. */
export function isD1CancelledCouponStatus(value: unknown): boolean {
  const status = String(value ?? "").trim().toLowerCase().replace(/[ -]+/g, "_");
  return status === "cancelled" || status === "canceled";
}

export function buildD1CouponStakeInsertSql(): string {
  return (
    "INSERT OR IGNORE INTO bankroll_transactions " +
    "(id, owner_id, transaction_type, amount, balance_after, coupon_id, occurred_at, note, type) " +
    "SELECT ?, c.owner_id, 'stake', c.stake, NULL, c.id, ?, ?, 'stake' FROM coupons c " +
    "WHERE c.id = ? AND c.owner_id = ? AND c.status = ? AND COALESCE(c.stake, 0) > 0 " +
    "AND upper(trim(COALESCE(c.source_class, 'UNCLASSIFIED'))) <> 'PAPER' " +
    "AND NOT EXISTS (SELECT 1 FROM bankroll_transactions s WHERE s.owner_id = c.owner_id " +
    "AND s.coupon_id = c.id AND s.transaction_type = 'stake')"
  );
}

export function buildD1CouponReturnUpsertSql(): string {
  return (
    "INSERT INTO bankroll_transactions " +
    "(id, owner_id, transaction_type, amount, balance_after, coupon_id, occurred_at, note, type) " +
    "SELECT ?, c.owner_id, 'return', ?, NULL, c.id, ?, ?, 'payout' FROM coupons c " +
    "WHERE c.id = ? AND c.owner_id = ? AND c.status = ? AND COALESCE(c.stake, 0) > 0 " +
    "AND upper(trim(COALESCE(c.source_class, 'UNCLASSIFIED'))) <> 'PAPER' " +
    "AND EXISTS (SELECT 1 FROM bankroll_transactions s WHERE s.owner_id = c.owner_id " +
    "AND s.coupon_id = c.id AND s.transaction_type = 'stake') " +
    "ON CONFLICT(coupon_id) WHERE coupon_id IS NOT NULL AND transaction_type = 'return' " +
    "DO UPDATE SET amount = excluded.amount, note = excluded.note"
  );
}

/** Signed, owner-scoped return aggregation for coupon history/reporting. */
export function buildD1CouponReturnAggregateSql(): string {
  return (
    "SELECT owner_id, coupon_id, " +
    "SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'return' THEN 1 ELSE 0 END) AS return_transaction_count, " +
    "ROUND(SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'return' THEN amount ELSE 0 END), 2) AS recorded_return, " +
    "SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'stake' THEN 1 ELSE 0 END) AS stake_transaction_count, " +
    "ROUND(SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'stake' THEN amount ELSE 0 END), 2) AS recorded_stake " +
    "FROM bankroll_transactions WHERE owner_id = ? AND coupon_id IS NOT NULL " +
    "GROUP BY owner_id, coupon_id"
  );
}

export function buildD1CouponReturnDeleteSql(): string {
  return (
    "DELETE FROM bankroll_transactions WHERE owner_id = ? AND coupon_id = ? " +
    "AND transaction_type = 'return' AND EXISTS (" +
    "SELECT 1 FROM coupons c WHERE c.id = ? AND c.owner_id = ? AND c.status = ?)"
  );
}

export interface D1CouponLegForFinance {
  status: string;
  odds: number | null;
}

export interface D1CouponFinanceInput {
  stake: number | null;
  target_legs: number;
  coupon_type?: string;
  legs: D1CouponLegForFinance[];
}

export interface D1CouponFinanceResult {
  status: D1CouponStatus;
  legs: number;
  pending_legs: number;
  odds: number | null;
  potential_return: number | null;
  payout: number | null;
}

export function calculateD1CouponFinance(input: D1CouponFinanceInput): D1CouponFinanceResult {
  const count = input.legs.length;
  const couponType = String(input.coupon_type ?? "").trim().toUpperCase();
  const normalizedStatuses = input.legs.map((leg) => String(leg.status ?? "pending").trim().toLowerCase());
  const pending = input.legs.filter((leg) => isD1PendingCouponLegStatus(leg.status)).length;
  const lost = normalizedStatuses.filter((status) => status === "lost").length;
  const voidCount = normalizedStatuses.filter((status) => status === "void").length;
  const active = input.legs.filter((leg) => String(leg.status ?? "").trim().toLowerCase() !== "void");
  let status: D1CouponStatus;

  // Match the case-insensitive JACKPOT rule used by the automatic repair query.
  // Legacy target_legs is only a schema marker for JACKPOT, not its real leg count.
  const structureComplete = couponType === "JACKPOT"
    ? count >= 3 && count <= 20
    : count === input.target_legs;
  if (!structureComplete) status = "pending";
  else if (lost > 0) status = "lost";
  else if (pending > 0) status = "pending";
  else if (active.length === 0) status = "void";
  else status = "won";

  let odds: number | null = null;
  if (active.length > 0 && active.every((leg) => leg.odds != null && Number.isFinite(Number(leg.odds)) && Number(leg.odds) > 1)) {
    const raw = active.reduce((total, leg) => total * Number(leg.odds), 1);
    odds = Math.round(raw * 100) / 100;
  } else if (count > 0 && voidCount === count) {
    odds = 1;
  }

  const stake = input.stake == null ? null : Number(input.stake);
  const potentialReturn = stake != null && Number.isFinite(stake) && odds != null
    ? Math.round(stake * odds * 100) / 100
    : null;

  const payout = status === "void"
    ? (stake != null && Number.isFinite(stake) ? stake : null)
    : status === "won"
      ? potentialReturn
      : null;

  return {
    status,
    legs: count,
    pending_legs: pending,
    odds,
    potential_return: potentialReturn,
    payout,
  };
}


/**
 * Aggregate-only audit of settled official coupons and their bankroll ledger.
 * It deliberately returns counts, never owner IDs, coupon IDs, individual stakes,
 * payout amounts or account balances.
 */
export function buildD1CouponFinanceIntegrityQuery(): string {
  return (
    "WITH coupon_transactions AS (" +
    " SELECT owner_id, coupon_id, " +
    " SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'return' THEN 1 ELSE 0 END) AS return_count, " +
    " ROUND(SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'return' THEN amount ELSE 0 END), 2) AS return_amount, " +
    " SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'stake' THEN 1 ELSE 0 END) AS stake_count, " +
    " ROUND(SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'stake' THEN amount ELSE 0 END), 2) AS stake_amount " +
    " FROM bankroll_transactions WHERE coupon_id IS NOT NULL GROUP BY owner_id, coupon_id" +
    "), settled_official_coupons AS (" +
    " SELECT c.id, c.owner_id, lower(trim(COALESCE(c.status, ''))) AS status, " +
    " c.stake, c.potential_return, c.settled_at, " +
    " COALESCE(t.return_count, 0) AS return_count, " +
    " COALESCE(t.return_amount, 0) AS return_amount, " +
    " COALESCE(t.stake_count, 0) AS stake_count, " +
    " COALESCE(t.stake_amount, 0) AS stake_amount " +
    " FROM coupons c LEFT JOIN coupon_transactions t " +
    " ON t.owner_id = c.owner_id AND t.coupon_id = c.id " +
    " WHERE upper(trim(COALESCE(c.source_class, 'UNCLASSIFIED'))) <> 'PAPER' " +
    " AND lower(trim(COALESCE(c.status, ''))) IN ('won','lost','void','cancelled','canceled')" +
    "), recent_settlements AS (" +
    " SELECT * FROM settled_official_coupons " +
    " WHERE julianday(settled_at) >= julianday('now', '-24 hours')" +
    "), ledger_balances AS (" +
    " SELECT owner_id, id, occurred_at, balance_after, " +
    " ROUND(SUM(CASE " +
    " WHEN lower(COALESCE(transaction_type, '')) IN ('deposit','return') THEN ABS(amount) " +
    " WHEN lower(COALESCE(transaction_type, '')) = 'adjustment' THEN amount " +
    " ELSE -ABS(amount) END) OVER (PARTITION BY owner_id ORDER BY occurred_at, id " +
    " ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), 2) AS expected_balance " +
    " FROM bankroll_transactions" +
    ") " +
    "SELECT " +
    " (SELECT COUNT(*) FROM recent_settlements) AS settled_official_coupons_24h, " +
    " (SELECT COUNT(*) FROM recent_settlements WHERE " +
    " (status = 'won' AND return_count = 1 AND potential_return IS NOT NULL AND stake IS NOT NULL " +
    " AND return_amount >= 0 AND (stake = 0 OR return_amount > stake) AND ABS(return_amount - potential_return) <= 0.01) OR " +
    " (status IN ('void','cancelled','canceled') AND return_count = 1 AND stake IS NOT NULL " +
    " AND ABS(return_amount - stake) <= 0.01)) AS coupons_with_one_correct_return_24h, " +
    " (SELECT COUNT(*) FROM recent_settlements WHERE status = 'lost' AND return_count = 0) AS lost_coupons_without_return_24h, " +
        " (SELECT COUNT(*) FROM recent_settlements WHERE " +
    " (status = 'won' AND (return_count = 0 OR potential_return IS NULL)) OR " +
    " (status IN ('void','cancelled','canceled') AND NOT (COALESCE(stake, 0) = 0 AND return_count = 0) " +
    " AND (return_count = 0 OR stake IS NULL))) AS missing_required_returns_24h, " +
    " (SELECT COUNT(*) FROM recent_settlements WHERE return_count > 1) AS duplicate_return_coupons_24h, " +
    " (SELECT COUNT(*) FROM recent_settlements WHERE status = 'lost' AND return_count > 0) AS lost_coupons_with_return_24h, " +
        " (SELECT COUNT(*) FROM recent_settlements WHERE status IN ('won','void','cancelled','canceled') AND return_count = 1 AND " +
    " ((status = 'won' AND (potential_return IS NULL OR stake IS NULL OR return_amount < 0 OR " +
    " (stake > 0 AND return_amount <= stake) OR ABS(return_amount - potential_return) > 0.01)) OR " +
    " (status IN ('void','cancelled','canceled') AND (stake IS NULL OR ABS(return_amount - stake) > 0.01))) " +
    " ) AS return_amount_mismatches_24h, " +
        " (SELECT COUNT(*) FROM recent_settlements WHERE stake IS NULL OR stake < 0 OR " +
    " (stake > 0 AND (stake_count <> 1 OR ABS(stake_amount - stake) > 0.01)) OR " +
    " (stake = 0 AND (stake_count <> 0 OR ABS(stake_amount) > 0.01))) AS stake_transaction_count_mismatches_24h, " +
    " (SELECT COUNT(*) FROM ledger_balances WHERE julianday(occurred_at) >= julianday('now', '-24 hours') " +
    " AND balance_after IS NOT NULL AND ABS(balance_after - expected_balance) > 0.01) AS bankroll_balance_mismatches_24h, " +
    " (SELECT COUNT(*) FROM ledger_balances WHERE julianday(occurred_at) >= julianday('now', '-24 hours') " +
    " AND balance_after IS NULL) AS bankroll_balance_missing_24h"
  );
}
