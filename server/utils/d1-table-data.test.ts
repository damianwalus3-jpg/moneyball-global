import { describe, expect, it } from "vitest";
import { mergeD1TablePages, toD1ImportValue } from "./d1-table-data";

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

  it("does not claim another page when the unique row count fits the limit", () => {
    const page = mergeD1TablePages([[{ id: "a" }, { id: "b" }]], 2);
    expect(page.has_more).toBe(false);
    expect(page.next_cursor).toBeNull();
  });
});

describe("D1 import bindings", () => {
  it("normalizes JSON object cells without losing nested data", () => {
    expect(toD1ImportValue("data_coverage", { xg: true })).toBe("{\"xg\":true}");
  });

  it("maps boolean CSV and JSON values to SQLite integers", () => {
    expect(toD1ImportValue("verified", true)).toBe(1);
    expect(toD1ImportValue("verified", "false")).toBe(0);
  });

  it("rejects malformed booleans and non-finite numeric values", () => {
    expect(() => toD1ImportValue("verified", "perhaps")).toThrow("INVALID_BOOLEAN_VALUE");
    expect(() => toD1ImportValue("probability", Number.NaN)).toThrow("INVALID_NUMERIC_VALUE");
  });
});


describe("D1 table export binary ID order", () => {
  it("uses the same digit-before-letter order as SQLite BINARY collation", () => {
    const page = mergeD1TablePages([
      [{ id: "a0000000", value: "letter" }],
      [{ id: "90000000", value: "digit" }, { id: "b0000000", value: "next" }],
    ], 2);
    expect(page.rows.map((row) => row["id"])).toEqual(["90000000", "a0000000"]);
    expect(page.next_cursor).toBe("a0000000");
    expect(page.has_more).toBe(true);
  });
});
