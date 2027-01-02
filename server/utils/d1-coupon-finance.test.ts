import { describe, expect, it } from "vitest";
import {
  buildD1CouponFinanceIntegrityQuery,
  buildD1GlobalCouponSettlementIntegrityQuery,
  buildD1CouponReturnAggregateSql,
  calculateD1CouponFinance,
  isOfficialD1CouponFinanceSource,
  isD1CancelledCouponStatus,
  buildD1CouponStakeInsertSql,
  buildD1CouponReturnUpsertSql,
  buildD1CouponReturnDeleteSql,
} from "./d1-coupon-finance";

describe("legacy cancellation status guard", () => {
  it("recognizes both stored cancellation spellings without matching active or won coupons", () => {
    expect(isD1CancelledCouponStatus("cancelled")).toBe(true);
    expect(isD1CancelledCouponStatus("canceled")).toBe(true);
    expect(isD1CancelledCouponStatus(" CANCELED ")).toBe(true);
    expect(isD1CancelledCouponStatus("in play")).toBe(false);
    expect(isD1CancelledCouponStatus("won")).toBe(false);
  });
});

describe("coupon history return aggregation", () => {
  it("preserves ledger signs so a negative return cannot become a positive payout", () => {
    const sql = buildD1CouponReturnAggregateSql();
    expect(sql).toContain("ROUND(SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'return' THEN amount ELSE 0 END), 2) AS recorded_return");
    expect(sql).toContain("owner_id = ?");
    expect(sql).toContain("lower(COALESCE(transaction_type, '')) = 'return'");
    expect(sql).toContain("AS stake_transaction_count");
    expect(sql).toContain("AS recorded_stake");
    expect(sql).not.toContain("ABS(amount)");
  });
});

describe("aggregate-only GLOBAL coupon settlement integrity query", () => {
  it("isolates GLOBAL coupons by durable scope marker/name and excludes PAPER rows", () => {
    const sql = buildD1GlobalCouponSettlementIntegrityQuery();
    expect(sql).toContain("GLOBAL_COUPON_SCOPE_V1");
    expect(sql).toContain("MONEYBALL AUTO GLOBAL %");
    expect(sql).toContain("upper(trim(COALESCE(c.source_class,'UNCLASSIFIED'))) <> 'PAPER'");
    expect(sql).toContain("gc.id=cl.coupon_id AND gc.owner_id=cl.owner_id");
    expect(sql).toContain("gc.id=bt.coupon_id AND gc.owner_id=bt.owner_id");
    expect(sql).toContain("FROM bankroll_transactions WHERE owner_id IN (SELECT DISTINCT owner_id FROM global_coupons)");
    expect(sql).toContain("global_wallet_balance_mismatches_24h");
    expect(sql).toContain("global_wallet_balance_missing_24h");
    expect(sql).not.toContain("MONEYBALL AUTO EUROPA");
  });

  it("can restrict the G6 aggregate to the authenticated owner for generator readiness", () => {
    const sql = buildD1GlobalCouponSettlementIntegrityQuery("owner-123");
    expect(sql).toContain("OR COALESCE(c.name, '') LIKE 'MONEYBALL AUTO GLOBAL %') AND c.owner_id=?");
    expect(sql).toContain("global_wallet_balance_mismatches_24h");
  });

  it("requires a verified owner-linked result and a distinct-source delimiter", () => {
    const sql = buildD1GlobalCouponSettlementIntegrityQuery();
    expect(sql).toContain("mr.owner_id=cl.owner_id");
    expect(sql).toContain("mr.verified=1");
    expect(sql).toContain("instr(COALESCE(mr.source,''),'+')>0");
    expect(sql).toContain("COALESCE(p.match_id,cl.match_id)");
    expect(sql).not.toContain("instr(COALESCE(mr.source,''),'Highlightly') >= 0");
  });

  it("checks exactly-once stakes, returns, refunds and lost-coupon no-return rules", () => {
    const sql = buildD1GlobalCouponSettlementIntegrityQuery();
    expect(sql).toContain("global_won_coupons_with_one_correct_return_24h");
    expect(sql).toContain("global_void_coupons_with_correct_refund_24h");
    expect(sql).toContain("global_lost_coupons_without_return_24h");
    expect(sql).toContain("global_duplicate_return_coupons_24h");
    expect(sql).toContain("global_lost_coupons_with_return_24h");
    expect(sql).toContain("global_return_finance_mismatches_24h");
    expect(sql).toContain("global_stake_finance_mismatches_24h");
    expect(sql).toContain("return_count=1");
    expect(sql).toContain("stake_count<>1");
    expect(sql).toContain("ABS(return_amount-potential_return)<=0.01");
    expect(sql).toContain("stake=0 AND return_count=0 AND ABS(return_amount)<=0.01");
    expect(sql).toContain("stake>0 AND return_count=1 AND ABS(return_amount-stake)<=0.01");
  });

  it("exposes only aggregate counts, never coupon, owner, match or money columns", () => {
    const sql = buildD1GlobalCouponSettlementIntegrityQuery();
    const projection = sql.slice(sql.lastIndexOf(" SELECT"));
    expect(projection).toContain("global_official_coupons_total");
    expect(projection).toContain("global_official_settlements_24h");
    // Internal scalar COUNT subqueries may read identifiers for joins/filtering;
    // only the outer projection is exposed, and every exposed field is an alias.
    expect(projection.match(/AS global_[a-z0-9_]+/g) ?? []).toHaveLength(18);
    expect(projection).not.toMatch(/\\bAS (?:id|owner_id|coupon_id|match_id|stake|amount)\\b/);
  });
});

describe("aggregate-only D1 coupon finance integrity query", () => {
  it("joins return and stake transactions by both owner and coupon", () => {
    const sql = buildD1CouponFinanceIntegrityQuery();
    expect(sql).toContain("t.owner_id = c.owner_id AND t.coupon_id = c.id");
    expect(sql).toContain("lower(COALESCE(transaction_type, '')) = 'return'");
    expect(sql).toContain("AS stake_count");
    expect(sql).toContain("AS stake_amount");
    expect(sql).toContain("GROUP BY owner_id, coupon_id");
    expect(sql).toContain("lower(COALESCE(transaction_type, '')) = 'stake'");
  });

  it("excludes PAPER coupons and checks exact won, void and lost ledger states", () => {
    const sql = buildD1CouponFinanceIntegrityQuery();
    expect(sql).toContain("upper(trim(COALESCE(c.source_class, 'UNCLASSIFIED'))) <> 'PAPER'");
    expect(sql).toContain("lower(trim(COALESCE(c.status, ''))) IN ('won','lost','void','cancelled','canceled')");
    expect(sql).toContain("status = 'won' AND return_count = 1");
    expect(sql).toContain("return_amount >= 0 AND (stake = 0 OR return_amount > stake)");
    expect(sql).toContain("return_amount < 0");
    expect(sql).toContain("(stake > 0 AND return_amount <= stake)");
    expect(sql).toContain("status IN ('void','cancelled','canceled') AND return_count = 1");
    expect(sql).toContain("status = 'lost' AND return_count = 0");
    expect(sql).toContain("COALESCE(stake, 0) = 0 AND return_count = 0");
    expect(sql).toContain("(stake = 0 AND (stake_count <> 0 OR ABS(stake_amount) > 0.01))");
    expect(sql).toContain("ABS(stake_amount - stake) > 0.01");
    expect(sql).toContain("duplicate_return_coupons_24h");
    expect(sql).toContain("return_amount_mismatches_24h");
  });

  it("recomputes recent running balances using the same ordered ledger rules", () => {
    const sql = buildD1CouponFinanceIntegrityQuery();
    expect(sql).toContain("PARTITION BY owner_id ORDER BY occurred_at, id");
    expect(sql).toContain("bankroll_balance_mismatches_24h");
    expect(sql).toContain("bankroll_balance_missing_24h");
    expect(sql).toContain("julianday('now', '-24 hours')");
  });

  it("returns only aggregate counts, never financial records or amounts", () => {
    const sql = buildD1CouponFinanceIntegrityQuery();
    const finalProjection = sql.slice(sql.indexOf("(SELECT COUNT(*)"));
    expect(finalProjection).toContain("settled_official_coupons_24h");
    expect(finalProjection).toContain("coupons_with_one_correct_return_24h");
    expect(finalProjection).not.toContain("SELECT owner_id");
    expect(finalProjection).not.toContain("SELECT coupon_id");
    expect(finalProjection).not.toContain("SELECT balance_after");
    expect(finalProjection).not.toContain("SELECT return_amount");
    expect(finalProjection).not.toContain("SELECT potential_return");
    expect(finalProjection).not.toContain("SELECT stake");
  });

  it("keeps a JACKPOT with fewer than three stored legs pending", () => {
    const result = calculateD1CouponFinance({
      stake: 5, target_legs: 3, coupon_type: "JACKPOT",
      legs: [{ status: "won", odds: 1.7 }, { status: "won", odds: 1.7 }],
    });
    expect(result).toMatchObject({ status: "pending", legs: 2, payout: null });
  });

  it("settles a JACKPOT with exactly three terminal winning legs", () => {
    const result = calculateD1CouponFinance({
      stake: 5, target_legs: 3, coupon_type: "jackpot",
      legs: [{status:"won",odds:1.4},{status:"won",odds:1.4},{status:"won",odds:1.4}],
    });
    expect(result.status).toBe("won");
    expect(result.legs).toBe(3);
    expect(result.payout).toBe(13.7);
  });

  it("settles a PAPER outcome-only coupon from results without computing odds or payout", () => {
    const result = calculateD1CouponFinance({
      stake: null,
      target_legs: 1,
      coupon_type: "MAIN",
      legs: [{ status: "won", odds: null }],
    });
    expect(result).toEqual({
      status: "won",
      legs: 1,
      pending_legs: 0,
      odds: null,
      potential_return: null,
      payout: null,
    });
    expect(isOfficialD1CouponFinanceSource("PAPER")).toBe(false);
  });

  it("normalizes PAPER and exposes idempotent ledger repair statements", () => {
    expect(isOfficialD1CouponFinanceSource("PAPER")).toBe(false);
    expect(isOfficialD1CouponFinanceSource(" paper ")).toBe(false);
    expect(isOfficialD1CouponFinanceSource("MODEL")).toBe(true);
    expect(isOfficialD1CouponFinanceSource(null)).toBe(true);
    const stakeSql=buildD1CouponStakeInsertSql();
    expect(stakeSql).toContain("INSERT OR IGNORE INTO bankroll_transactions");
    expect(stakeSql).toContain("NOT EXISTS");
    expect(stakeSql).toContain("upper(trim(COALESCE(c.source_class, 'UNCLASSIFIED'))) <> 'PAPER'");
    const returnSql=buildD1CouponReturnUpsertSql();
    expect(returnSql).toContain("ON CONFLICT(coupon_id)");
    expect(returnSql).toContain("transaction_type = 'return'");
    expect(returnSql).toContain("upper(trim(COALESCE(c.source_class, 'UNCLASSIFIED'))) <> 'PAPER'");
    expect(returnSql).toContain("DO UPDATE SET amount = excluded.amount, note = excluded.note");
    expect(returnSql).not.toContain("occurred_at = excluded.occurred_at");
    expect(buildD1CouponReturnDeleteSql()).toContain("DELETE FROM bankroll_transactions");
  });
});
