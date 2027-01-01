import { describe, expect, it } from "vitest";
import {
  buildD1CouponGeneratorCouponsQuery,
  buildD1CouponGeneratorLegQueries,
  buildD1CouponGeneratorLinkedPredictionQueries,
  buildD1CouponGeneratorMatchesQuery,
  buildD1CouponGeneratorPredictionQueries,
  D1_COUPON_GENERATOR_MAX_COUPONS,
  D1_COUPON_GENERATOR_MAX_LEGS,
  D1_COUPON_GENERATOR_MAX_MATCHES,
  D1_COUPON_GENERATOR_MAX_PREDICTIONS_PER_STORE,
} from "./d1-coupon-generator-context";

describe("bounded D1 coupon-generator context queries", () => {
  it("loads only the requested Brussels day and following day with a hard match cap", () => {
    const query = buildD1CouponGeneratorMatchesQuery(
      "owner-1",
      "2027-01-02T00:00:00.000Z",
      "2027-01-04T00:00:00.000Z",
      "2027-01-02",
      "2027-01-03",
    );
    expect(query.sql).toContain("owner_id = ?");
    expect(query.sql).toContain("kickoff_at >= ? AND kickoff_at < ?");
    expect(query.sql).toContain("kickoff_date BETWEEN ? AND ?");
    expect(query.sql).toContain("LIMIT " + (D1_COUPON_GENERATOR_MAX_MATCHES + 1));
    expect(query.bindings).toEqual([
      "owner-1",
      "2027-01-02T00:00:00.000Z",
      "2027-01-04T00:00:00.000Z",
      "2027-01-02",
      "2027-01-03",
    ]);
  });

  it("keeps all active coupons plus target-day coupons and fails closed at the hard cap", () => {
    const query = buildD1CouponGeneratorCouponsQuery(
      "owner-1",
      "2027-01-02T00:00:00.000Z",
      "2027-01-03T00:00:00.000Z",
      "2027-01-02",
    );
    expect(query.sql).toContain("owner_id = ?");
    expect(query.sql).toContain("status IN ('pending','open','in_play')");
    expect(query.sql).toContain("created_at >= ? AND created_at < ?");
    expect(query.sql).toContain("COUPON_TARGET_DATE_V1:2027-01-02");
    expect(query.sql).toContain("LIMIT " + (D1_COUPON_GENERATOR_MAX_COUPONS + 1));
    expect(query.bindings[0]).toBe("owner-1");
    expect(query.bindings[1]).toBe("2027-01-02T00:00:00.000Z");
    expect(query.bindings[2]).toBe("2027-01-03T00:00:00.000Z");
  });

  it("reads only pending predictions for the requested owner and fixture IDs", () => {
    const queries = buildD1CouponGeneratorPredictionQueries(
      "owner-1",
      ["match-1", "match-2", "match-1"],
    );
    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toContain("owner_id = ?");
    expect(queries[0]?.sql).toContain("settlement_status = 'pending'");
    expect(queries[0]?.sql).toContain("match_id IN (?,?)");
    expect(queries[0]?.sql).toContain("LIMIT " + (D1_COUPON_GENERATOR_MAX_PREDICTIONS_PER_STORE + 1));
    expect(queries[0]?.bindings).toEqual(["owner-1", "match-1", "match-2"]);
  });

  it("chunks prediction reads below D1's 100-parameter limit including owner scope", () => {
    const ids = Array.from({ length: 205 }, (_, index) => "match-" + index);
    const queries = buildD1CouponGeneratorPredictionQueries("owner-1", ids);
    expect(queries).toHaveLength(3);
    expect(queries.every((query) => query.bindings.length <= 100)).toBe(true);
    expect(queries.map((query) => query.bindings.length)).toEqual([100, 100, 8]);
  });

  it("uses only missing-linked prediction IDs for historical coupon-leg fallback", () => {
    const queries = buildD1CouponGeneratorLinkedPredictionQueries(
      "owner-1",
      ["prediction-1", "prediction-1", "prediction-2"],
    );
    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toContain("owner_id = ?");
    expect(queries[0]?.sql).toContain("id IN (?,?)");
    expect(queries[0]?.bindings).toEqual(["owner-1", "prediction-1", "prediction-2"]);
    expect(queries[0]?.bindings.length).toBeLessThanOrEqual(100);
  });

  it("loads legs only for relevant owner-scoped coupon IDs and chunks them safely", () => {
    const ids = Array.from({ length: 205 }, (_, index) => "coupon-" + index);
    const queries = buildD1CouponGeneratorLegQueries("owner-1", ids);
    expect(queries).toHaveLength(3);
    expect(queries.every((query) => query.sql.includes("owner_id = ?"))).toBe(true);
    expect(queries.every((query) => query.bindings.length <= 100)).toBe(true);
    expect(queries.every((query) => query.sql.includes("ORDER BY created_at ASC, leg_number ASC"))).toBe(true);
    expect(queries.every((query) => query.sql.includes("LIMIT " + (D1_COUPON_GENERATOR_MAX_LEGS + 1)))).toBe(true);
  });

  it("returns no prediction or leg reads when the current context has no IDs", () => {
    expect(buildD1CouponGeneratorPredictionQueries("owner-1", [])).toEqual([]);
    expect(buildD1CouponGeneratorLinkedPredictionQueries("owner-1", [])).toEqual([]);
    expect(buildD1CouponGeneratorLegQueries("owner-1", [])).toEqual([]);
  });
});
