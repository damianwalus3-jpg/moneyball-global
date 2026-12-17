import { describe, expect, it } from "vitest";
import {
  mergeD1TablePages,
  partitionD1PredictionRows,
  toD1ImportValue,
} from "./d1-table-data";

describe("D1 table export pagination", () => {
  it("merges, de-duplicates and sorts rows from multiple prediction stores", () => {
    const page = mergeD1TablePages([
      [{ id: "c", value: 3 }, { id: "a", value: 1 }],
      [{ id: "b", value: 2 }, { id: "a", value: 99 }],
    ], 2);
    expect(page.rows.map((row) => row["id"])).toEqual(["a", "b"]);
    expect(page.rows[0]?.["value"]).toBe(1);
    expect(page.has_more).toBe(true);
    expect(page.next_cursor).toBe("b");
  });

  it("uses SQLite binary ordering rather than locale-dependent text ordering", () => {
    const page = mergeD1TablePages([
      [{ id: "a-2" }, { id: "A-1" }],
      [{ id: "a-1" }, { id: "B-1" }],
    ], 4);
    expect(page.rows.map((row) => row["id"])).toEqual(["A-1", "B-1", "a-1", "a-2"]);
  });

  it("does not claim another page when the unique row count fits the limit", () => {
    const page = mergeD1TablePages([[{ id: "a" }, { id: "b" }]], 2);
    expect(page.has_more).toBe(false);
    expect(page.next_cursor).toBeNull();
  });

  it("removes rows without a stable ID from an export page", () => {
    const page = mergeD1TablePages([[{ id: "" }, { value: 1 }, { id: "a" }]], 10);
    expect(page.rows).toEqual([{ id: "a" }]);
  });
});

describe("D1 import bindings", () => {
  it("normalizes JSON object cells without losing nested data", () => {
    expect(toD1ImportValue("data_coverage", { xg: true })).toBe("{\"xg\":true}");
  });

  it("maps boolean CSV and JSON values to SQLite integers", () => {
    expect(toD1ImportValue("verified", true)).toBe(1);
    expect(toD1ImportValue("verified", "false")).toBe(0);
    expect(toD1ImportValue("disabled", false)).toBe(0);
  });

  it("rejects malformed booleans and non-finite numeric values", () => {
    expect(() => toD1ImportValue("verified", "perhaps")).toThrow("INVALID_BOOLEAN_VALUE");
    expect(() => toD1ImportValue("probability", Number.NaN)).toThrow("INVALID_NUMERIC_VALUE");
  });

  it("partitions prediction restores so coupon-linked IDs remain in main", () => {
    const rows = [
      { id: "023e4567-e89b-42d3-a456-426614174000", match_id: "m-a" },
      { id: "123e4567-e89b-42d3-a456-426614174001", match_id: "m-b" },
      { id: "223e4567-e89b-42d3-a456-426614174002", match_id: "m-c" },
    ];
    const page = partitionD1PredictionRows(rows, new Set([rows[1]!.id]));
    expect(page.main).toEqual([rows[1]]);
    expect(page.predictions_a).toEqual([rows[0], rows[2]]);
    expect(page.predictions_b).toEqual([]);
  });

  it("rejects malformed prediction UUIDs before assigning a shard", () => {
    expect(() => partitionD1PredictionRows([{ id: "not-a-uuid" }], new Set())).toThrow(/Invalid UUID/);
  });
});
