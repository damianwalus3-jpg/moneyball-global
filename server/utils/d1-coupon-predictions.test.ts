import { describe, expect, it } from "vitest";
import { D1_MAX_BOUND_PARAMETERS, D1_QUERY_CHUNK_SIZE } from "./d1-query-chunk";
import { buildD1CouponPredictionMatchQueries } from "./d1-coupon-predictions";

describe("D1 coupon-page prediction reads", () => {
  it("uses a single owner/match-index query instead of a two-step prediction-ID lookup", () => {
    const queries = buildD1CouponPredictionMatchQueries("owner-1", ["match-a", "match-b"]);

    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toBe(
      "SELECT * FROM predictions WHERE owner_id = ? AND match_id IN (?,?)",
    );
    expect(queries[0]?.bindings).toEqual(["owner-1", "match-a", "match-b"]);
    expect(queries[0]?.sql).not.toContain("SELECT id FROM predictions");
    expect(queries[0]?.sql).not.toContain(" AND id IN ");
  });

  it("deduplicates match IDs and skips empty values without changing owner scope", () => {
    const queries = buildD1CouponPredictionMatchQueries(
      "owner-1",
      ["match-a", "", "match-a", "match-b"],
    );
    expect(queries).toHaveLength(1);
    expect(queries[0]?.bindings).toEqual(["owner-1", "match-a", "match-b"]);
  });

  it("chunks matches below D1's 100-parameter limit including owner_id", () => {
    const matchIds = Array.from({ length: D1_QUERY_CHUNK_SIZE + 1 }, (_, index) => "match-" + index);
    const queries = buildD1CouponPredictionMatchQueries("owner-1", matchIds);

    expect(D1_QUERY_CHUNK_SIZE + 1).toBeGreaterThan(D1_QUERY_CHUNK_SIZE);
    expect(queries).toHaveLength(2);
    expect(queries[0]?.bindings).toHaveLength(D1_MAX_BOUND_PARAMETERS);
    expect(queries[1]?.bindings).toHaveLength(2);
    expect(queries.every((query) => query.bindings[0] === "owner-1")).toBe(true);
    expect(queries.every((query) => query.bindings.length <= D1_MAX_BOUND_PARAMETERS)).toBe(true);
  });

  it("returns no SQL statements when a scan has no eligible match IDs", () => {
    expect(buildD1CouponPredictionMatchQueries("owner-1", ["", ""])).toEqual([]);
  });
});
