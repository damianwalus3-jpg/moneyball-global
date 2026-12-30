import { describe, expect, it } from "vitest";
import { buildD1CouponLinkedPredictionsQuery } from "./d1-coupon-linked-predictions-query";

describe("D1 coupon-linked prediction query", () => {
  it("uses the owner+prediction covering index and deduplicates IDs", () => {
    const query = buildD1CouponLinkedPredictionsQuery(" owner-1 ", ["p-1", "p-2", "p-1", "", "  "]);
    expect(query).toEqual({
      sql:
        "SELECT prediction_id FROM coupon_legs INDEXED BY coupon_legs_owner_prediction_idx " +
        "WHERE owner_id=? AND prediction_id IN (?,?,?)",
      bindings: ["owner-1", "p-1", "p-2", ""].filter(value => value !== ""),
    });
  });

  it("skips empty owners and empty prediction batches", () => {
    expect(buildD1CouponLinkedPredictionsQuery("", ["p-1"])).toBeNull();
    expect(buildD1CouponLinkedPredictionsQuery("owner-1", [])).toBeNull();
    expect(buildD1CouponLinkedPredictionsQuery("owner-1", [" ", ""])).toBeNull();
  });
});
