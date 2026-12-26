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



/**
 * Aggregate-only GLOBAL settlement acceptance audit. GLOBAL coupons are isolated
 * by their durable scope marker/name; source results must be verified and show
 * two distinct providers in the persisted source label. The query never returns
 * owner/coupon/match identifiers or individual financial amounts.
 */
export function buildD1GlobalCouponSettlementIntegrityQuery(ownerId?: string): string {
  const globalScope =
    "(instr(COALESCE(c.notes, ''), 'GLOBAL_COUPON_SCOPE_V1') > 0 " +
    "OR COALESCE(c.name, '') LIKE 'MONEYBALL AUTO GLOBAL %')" +
    (ownerId == null ? "" : " AND c.owner_id=?");
  const terminalStatuses = "('won','lost','void','cancelled','canceled')";
  return (
    "WITH global_coupons AS (" +
    " SELECT c.id,c.owner_id,lower(trim(COALESCE(c.status,''))) AS status," +
    " upper(trim(COALESCE(c.coupon_type,''))) AS coupon_type," +
    " COALESCE(c.target_legs,0) AS target_legs,c.stake,c.potential_return,c.settled_at" +
    " FROM coupons c WHERE " + globalScope +
    " AND upper(trim(COALESCE(c.source_class,'UNCLASSIFIED'))) <> 'PAPER'" +
    "), global_leg_rollup AS (" +
    " SELECT cl.owner_id,cl.coupon_id,COUNT(*) AS actual_legs," +
    " SUM(CASE WHEN lower(replace(replace(COALESCE(cl.status,'pending'),' ','_'),'-','_')) NOT IN ('won','lost','void') THEN 1 ELSE 0 END) AS pending_legs," +
    " SUM(CASE WHEN lower(replace(replace(COALESCE(cl.status,'pending'),' ','_'),'-','_')) = 'lost' THEN 1 ELSE 0 END) AS lost_legs," +
    " SUM(CASE WHEN lower(replace(replace(COALESCE(cl.status,'pending'),' ','_'),'-','_')) IN ('won','lost','void') THEN 1 ELSE 0 END) AS terminal_legs" +
    " FROM coupon_legs cl INNER JOIN global_coupons gc ON gc.id=cl.coupon_id AND gc.owner_id=cl.owner_id" +
    " GROUP BY cl.owner_id,cl.coupon_id" +
    "), global_ledger AS (" +
    " SELECT bt.owner_id,bt.coupon_id," +
    " SUM(CASE WHEN lower(COALESCE(bt.transaction_type,''))='stake' THEN 1 ELSE 0 END) AS stake_count," +
    " ROUND(SUM(CASE WHEN lower(COALESCE(bt.transaction_type,''))='stake' THEN bt.amount ELSE 0 END),2) AS stake_amount," +
    " SUM(CASE WHEN lower(COALESCE(bt.transaction_type,''))='return' THEN 1 ELSE 0 END) AS return_count," +
    " ROUND(SUM(CASE WHEN lower(COALESCE(bt.transaction_type,''))='return' THEN bt.amount ELSE 0 END),2) AS return_amount" +
    " FROM bankroll_transactions bt INNER JOIN global_coupons gc ON gc.id=bt.coupon_id AND gc.owner_id=bt.owner_id" +
    " GROUP BY bt.owner_id,bt.coupon_id" +
    "), global_settled AS (" +
    " SELECT gc.*,COALESCE(l.actual_legs,0) AS actual_legs,COALESCE(l.pending_legs,0) AS pending_legs," +
    " COALESCE(l.lost_legs,0) AS lost_legs,COALESCE(l.terminal_legs,0) AS terminal_legs," +
    " COALESCE(t.stake_count,0) AS stake_count,COALESCE(t.stake_amount,0) AS stake_amount," +
    " COALESCE(t.return_count,0) AS return_count,COALESCE(t.return_amount,0) AS return_amount" +
    " FROM global_coupons gc LEFT JOIN global_leg_rollup l ON l.owner_id=gc.owner_id AND l.coupon_id=gc.id" +
    " LEFT JOIN global_ledger t ON t.owner_id=gc.owner_id AND t.coupon_id=gc.id" +
    "), recent_global_settlements AS (" +
    " SELECT * FROM global_settled WHERE status IN " + terminalStatuses +
    " AND julianday(settled_at)>=julianday('now','-24 hours')" +
    "), dual_source_global_results AS (" +
    " SELECT DISTINCT rgs.owner_id,COALESCE(p.match_id,cl.match_id) AS match_id,mr.match_id AS result_match_id" +
    " FROM recent_global_settlements rgs INNER JOIN coupon_legs cl ON cl.owner_id=rgs.owner_id AND cl.coupon_id=rgs.id" +
    " LEFT JOIN predictions p ON p.owner_id=cl.owner_id AND p.id=cl.prediction_id" +
    " INNER JOIN match_results mr ON mr.owner_id=cl.owner_id AND mr.match_id=COALESCE(p.match_id,cl.match_id) AND mr.verified=1" +
    " WHERE COALESCE(p.match_id,cl.match_id) IS NOT NULL AND instr(COALESCE(mr.source,''),'+')>0" +
    "), ledger_balances AS (" +
    " SELECT owner_id,id,coupon_id,occurred_at,balance_after," +
    " ROUND(SUM(CASE WHEN lower(COALESCE(transaction_type,'')) IN ('deposit','return') THEN ABS(amount)" +
    " WHEN lower(COALESCE(transaction_type,''))='adjustment' THEN amount ELSE -ABS(amount) END)" +
    " OVER (PARTITION BY owner_id ORDER BY occurred_at,id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW),2) AS expected_balance" +
    " FROM bankroll_transactions WHERE owner_id IN (SELECT DISTINCT owner_id FROM global_coupons)" +
    "), recent_global_wallet_entries AS (" +
    " SELECT lb.* FROM ledger_balances lb INNER JOIN recent_global_settlements rgs" +
    " ON rgs.owner_id=lb.owner_id AND rgs.id=lb.coupon_id" +
    ") " +
    "SELECT " +
    " (SELECT COUNT(*) FROM global_coupons) AS global_official_coupons_total," +
    " (SELECT COUNT(*) FROM global_coupons WHERE status IN ('pending','open','in_play')) AS global_active_coupons," +
    " (SELECT COUNT(*) FROM global_coupons WHERE status IN " + terminalStatuses + ") AS global_terminal_coupons," +
    " (SELECT COUNT(*) FROM global_coupons WHERE status IN ('pending','open','in_play') AND" +
    " ((coupon_type='JACKPOT' AND COALESCE((SELECT actual_legs FROM global_leg_rollup l WHERE l.owner_id=global_coupons.owner_id AND l.coupon_id=global_coupons.id),0) BETWEEN 3 AND 20)" +
    " OR (coupon_type<>'JACKPOT' AND COALESCE((SELECT actual_legs FROM global_leg_rollup l WHERE l.owner_id=global_coupons.owner_id AND l.coupon_id=global_coupons.id),0)=target_legs AND target_legs>0))) AS global_active_structurally_complete_coupons," +
    " (SELECT COUNT(*) FROM global_coupons WHERE status IN ('pending','open','in_play') AND id IN" +
    " (SELECT coupon_id FROM global_leg_rollup WHERE lost_legs>0 OR pending_legs=0)) AS global_active_coupons_ready_for_reconciliation," +
    " (SELECT COUNT(*) FROM global_leg_rollup WHERE actual_legs>0 AND terminal_legs=actual_legs) AS global_coupons_with_all_terminal_legs," +
    " (SELECT COUNT(*) FROM dual_source_global_results) AS global_coupon_matches_with_verified_dual_source_result," +
    " (SELECT COUNT(*) FROM recent_global_settlements) AS global_official_settlements_24h," +
    " (SELECT COUNT(*) FROM recent_global_settlements WHERE actual_legs>0 AND terminal_legs=actual_legs) AS global_settlements_with_all_terminal_legs_24h," +
    " (SELECT COUNT(*) FROM recent_global_settlements WHERE status='won' AND return_count=1 AND potential_return IS NOT NULL AND stake IS NOT NULL AND return_amount>=0 AND (stake=0 OR return_amount>stake) AND ABS(return_amount-potential_return)<=0.01) AS global_won_coupons_with_one_correct_return_24h," +
    " (SELECT COUNT(*) FROM recent_global_settlements WHERE status IN ('void','cancelled','canceled') AND ((stake=0 AND return_count=0 AND ABS(return_amount)<=0.01) OR (stake>0 AND return_count=1 AND ABS(return_amount-stake)<=0.01))) AS global_void_coupons_with_correct_refund_24h," +
    " (SELECT COUNT(*) FROM recent_global_settlements WHERE status='lost' AND return_count=0) AS global_lost_coupons_without_return_24h," +
    " (SELECT COUNT(*) FROM recent_global_settlements WHERE return_count>1) AS global_duplicate_return_coupons_24h," +
    " (SELECT COUNT(*) FROM recent_global_settlements WHERE status='lost' AND return_count>0) AS global_lost_coupons_with_return_24h," +
    " (SELECT COUNT(*) FROM recent_global_settlements WHERE" +
    " (status='won' AND (return_count<>1 OR potential_return IS NULL OR stake IS NULL OR return_amount<0 OR (stake>0 AND return_amount<=stake) OR ABS(return_amount-potential_return)>0.01)) OR" +
    " (status IN ('void','cancelled','canceled') AND (stake IS NULL OR NOT ((stake=0 AND return_count=0 AND ABS(return_amount)<=0.01) OR (stake>0 AND return_count=1 AND ABS(return_amount-stake)<=0.01))))) AS global_return_finance_mismatches_24h," +
    " (SELECT COUNT(*) FROM recent_global_settlements WHERE stake IS NULL OR stake<0 OR (stake>0 AND (stake_count<>1 OR ABS(stake_amount-stake)>0.01)) OR (stake=0 AND (stake_count<>0 OR ABS(stake_amount)>0.01))) AS global_stake_finance_mismatches_24h," +
    " (SELECT COUNT(*) FROM recent_global_wallet_entries WHERE balance_after IS NOT NULL AND ABS(balance_after-expected_balance)>0.01) AS global_wallet_balance_mismatches_24h," +
    " (SELECT COUNT(*) FROM recent_global_wallet_entries WHERE balance_after IS NULL) AS global_wallet_balance_missing_24h"
  );
}
