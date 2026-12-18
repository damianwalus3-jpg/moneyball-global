import { describe, expect, it } from "vitest";
import {
  buildD1CouponLegLookupQueries,
  chunkD1PendingResultMatchIds,
} from "./d1-automatic-results-sync";

describe("D1 pending result ID batching", () => {
  it("keeps every bound-ID query at or below 40 unique IDs", () => {
    const ids = Array.from({ length: 545 }, (_, index) => "match-" + index);
    const chunks = chunkD1PendingResultMatchIds(ids);
    expect(chunks.map((chunk) => chunk.length)).toEqual([
      ...Array(13).fill(40),
      25,
    ]);
    expect(chunks.flat()).toEqual(ids);
    expect(Math.max(...chunks.map((chunk) => chunk.length))).toBeLessThanOrEqual(40);
  });

  it("deduplicates IDs and removes blank values before chunking", () => {
    expect(chunkD1PendingResultMatchIds([" a ", "b", "a", "", "  ", "c"], 2))
      .toEqual([["a", "b"], ["c"]]);
  });

  it("uses a safe batch size when the requested size is invalid or too large", () => {
    const ids = Array.from({ length: 83 }, (_, index) => String(index));
    expect(chunkD1PendingResultMatchIds(ids, 500).map((chunk) => chunk.length))
      .toEqual([40, 40, 3]);
    expect(chunkD1PendingResultMatchIds(ids, 0).every((chunk) => chunk.length === 1)).toBe(true);
  });
});


describe("D1 coupon-leg lookup by authoritative prediction link", () => {
  it("finds legs even when their stored match_id differs from the canonical fixture", () => {
    const [query] = buildD1CouponLegLookupQueries("owner-1", "canonical-match", [
      "prediction-1",
      "prediction-2",
    ]);

    expect(query).toBeDefined();
    expect(query!.sql).toContain("WHERE owner_id = ? AND (match_id = ? OR prediction_id IN (?,?))");
    expect(query!.bindings).toEqual([
      "owner-1",
      "canonical-match",
      "prediction-1",
      "prediction-2",
    ]);
  });

  it("keeps prediction-ID lookup within the D1 bind-variable limit and preserves the match fallback", () => {
    const ids = Array.from({ length: 95 }, (_, index) => "prediction-" + index);
    const queries = buildD1CouponLegLookupQueries("owner-1", "canonical-match", ids);

    expect(queries.map((query) => query.bindings.length)).toEqual([42, 42, 17]);
    expect(queries.every((query) => query.sql.includes("match_id = ? OR prediction_id IN ("))).toBe(true);
    expect(queries.flatMap((query) => query.bindings.slice(2))).toEqual(ids);
  });

  it("still searches by canonical match ID when no prediction rows are found", () => {
    expect(buildD1CouponLegLookupQueries("owner-1", "canonical-match", [])).toEqual([{
      sql: "SELECT id, coupon_id, prediction_id, status FROM coupon_legs WHERE owner_id = ? AND (match_id = ?)",
      bindings: ["owner-1", "canonical-match"],
    }]);
  });
});
