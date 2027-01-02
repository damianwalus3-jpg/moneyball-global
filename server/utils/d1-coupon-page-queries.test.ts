import { describe, expect, it } from "vitest";
import {
  COUPON_PAGE_COUPON_LIMIT,
  buildD1CouponLegQueries,
} from "./d1-coupon-page-queries";

describe("bounded coupon page queries", () => {
  it("uses a bounded recent-coupon limit with one overflow row for truncation detection", () => {
    expect(COUPON_PAGE_COUPON_LIMIT).toBe(500);
  });

  it("returns no leg queries for an empty coupon set", () => {
    expect(buildD1CouponLegQueries("owner-1", [])).toEqual([]);
  });

  it("deduplicates coupon ids, keeps owner scope, and chunks leg lookups", () => {
    const ids = Array.from({ length: 205 }, (_, index) => "coupon-" + index);
    const queries = buildD1CouponLegQueries("owner-1", [...ids, ids[0]!, ""]);
    expect(queries).toHaveLength(3);
    expect(queries[0]?.bindings).toHaveLength(100);
    expect(queries[0]?.bindings[0]).toBe("owner-1");
    expect(queries[0]?.sql).toContain("WHERE owner_id = ? AND coupon_id IN (");
    expect(queries[0]?.sql).toContain("ORDER BY created_at ASC, leg_number ASC");
    expect(queries[2]?.bindings).toEqual(["owner-1", "coupon-198", "coupon-199", "coupon-200", "coupon-201", "coupon-202", "coupon-203", "coupon-204"]);
  });
});
