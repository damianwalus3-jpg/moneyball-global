import { describe, expect, it } from "vitest";
import { D1_QUERY_CHUNK_SIZE } from "./d1-query-chunk";
import { buildD1CouponLedgerQueries } from "./d1-coupon-ledger";

describe("buildD1CouponLedgerQueries", () => {
  it("does not issue a ledger scan when there are no coupons", () => {
    expect(buildD1CouponLedgerQueries("owner-1", [])).toEqual([]);
  });

  it("restricts every aggregate to the current owner's exact coupon IDs", () => {
    const queries = buildD1CouponLedgerQueries("owner-1", ["coupon-a", "coupon-b", "coupon-a"]);
    expect(queries).toHaveLength(1);
    expect(queries[0]?.bindings).toEqual(["owner-1", "coupon-a", "coupon-b"]);
    expect(queries[0]?.sql).toContain("WHERE owner_id = ? AND coupon_id IN (?,?)");
    expect(queries[0]?.sql).toContain("GROUP BY coupon_id");
    expect(queries[0]?.sql).not.toContain("coupon_id IS NOT NULL GROUP BY coupon_id");
  });

  it("chunks large coupon lists within the 100-parameter D1 limit", () => {
    const ids = Array.from({ length: D1_QUERY_CHUNK_SIZE + 3 }, (_, index) => "coupon-" + index);
    const queries = buildD1CouponLedgerQueries("owner-1", ids);
    expect(queries).toHaveLength(2);
    expect(queries[0]?.bindings).toHaveLength(100);
    expect(queries[1]?.bindings).toHaveLength(4);
    expect(queries.flatMap(query => query.bindings.slice(1))).toEqual(ids);
  });
});
