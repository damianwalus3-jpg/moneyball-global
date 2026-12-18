import { describe, expect, it } from "vitest";
import { buildD1CouponFinanceIntegrityQuery } from "./d1-coupon-finance";

describe("aggregate-only D1 coupon finance integrity query", () => {
  it("joins return and stake transactions by both owner and coupon", () => {
    const sql = buildD1CouponFinanceIntegrityQuery();
    expect(sql).toContain("t.owner_id = c.owner_id AND t.coupon_id = c.id");
    expect(sql).toContain("lower(COALESCE(transaction_type, '')) = 'return'");
    expect(sql).toContain("lower(COALESCE(transaction_type, '')) = 'stake'");
  });

  it("excludes PAPER coupons and checks exact won, void and lost ledger states", () => {
    const sql = buildD1CouponFinanceIntegrityQuery();
    expect(sql).toContain("upper(trim(COALESCE(c.source_class, 'UNCLASSIFIED'))) <> 'PAPER'");
    expect(sql).toContain("lower(trim(COALESCE(c.status, ''))) IN ('won','lost','void')");
    expect(sql).toContain("status = 'won' AND return_count = 1");
    expect(sql).toContain("status = 'void' AND return_count = 1");
    expect(sql).toContain("status = 'lost' AND return_count = 0");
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
});
