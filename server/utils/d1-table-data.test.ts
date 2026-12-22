import { describe, expect, it } from "vitest";
import {
  mergeD1TablePages,
  normalizeD1ImportRow,
  partitionD1PredictionRows,
  toD1ImportValue,
} from "./d1-table-data";
import { TABLES_IN_ORDER } from "../../src/lib/types";
import { buildD1TableExportQuery } from "./d1-table-export";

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


describe("owner-scoped D1 backup row normalization", () => {
  const columns = ["id", "owner_id", "match_id", "home_team", "status"];

  it("injects the authenticated owner when the backup row omits owner_id", () => {
    expect(normalizeD1ImportRow("matches", {
      id: "match-1",
      match_id: "external-1",
      home_team: "Home FC",
      status: "scheduled",
    }, "owner-session", columns)).toEqual({
      id: "match-1",
      owner_id: "owner-session",
      match_id: "external-1",
      home_team: "Home FC",
      status: "scheduled",
    });
  });

  it("rejects rows explicitly belonging to another owner", () => {
    expect(() => normalizeD1ImportRow("matches", {
      id: "match-foreign",
      owner_id: "owner-other",
      home_team: "Foreign FC",
    }, "owner-session", columns)).toThrow("IMPORT_ROW_WRONG_OWNER");
  });

  it("does not allow a backup to override the authenticated owner ID", () => {
    expect(normalizeD1ImportRow("matches", {
      id: "match-owned",
      owner_id: "owner-session",
      home_team: "Home FC",
      injected_admin_column: "must-not-import",
    }, "owner-session", columns)).toEqual({
      id: "match-owned",
      owner_id: "owner-session",
      home_team: "Home FC",
    });
  });

  it("ignores columns not present in the live target schema", () => {
    expect(normalizeD1ImportRow("matches", {
      id: "match-1",
      owner_id: "owner-session",
      home_team: "Home FC",
      obsolete_column: "legacy",
    }, "owner-session", ["id", "owner_id", "home_team"])).toEqual({
      id: "match-1",
      owner_id: "owner-session",
      home_team: "Home FC",
    });
  });

  it("skips system or shared Tracker categories without importing them as user-owned rows", () => {
    expect(normalizeD1ImportRow("moneyball_tracker_categories", {
      id: "system-category",
      owner_id: null,
      is_system: 1,
    }, "owner-session", ["id", "owner_id", "is_system"])).toBeNull();
    expect(normalizeD1ImportRow("moneyball_tracker_categories", {
      id: "system-category-2",
      owner_id: "owner-session",
      is_system: true,
    }, "owner-session", ["id", "owner_id", "is_system"])).toBeNull();
  });

  it("fails closed when the target schema cannot enforce IDs and ownership", () => {
    expect(() => normalizeD1ImportRow("matches", {
      id: "match-1", owner_id: "owner-session",
    }, "owner-session", ["id", "home_team"])).toThrow("D1_TARGET_SCHEMA_UNAVAILABLE");
    expect(() => normalizeD1ImportRow("matches", {
      home_team: "Home FC",
    }, "owner-session", columns)).toThrow("IMPORT_ROW_ID_REQUIRED");
    expect(() => normalizeD1ImportRow("matches", {
      id: "x".repeat(129),
    }, "owner-session", columns)).toThrow("IMPORT_ROW_ID_REQUIRED");
  });
});


describe("owner-scoped D1 table export query", () => {
  it.each(TABLES_IN_ORDER)("restricts %s exports to the authenticated owner with bound cursor/limit values", (table) => {
    const query = buildD1TableExportQuery(table, "owner-session", "cursor-row", 250);

    expect(query.sql).toBe(
      "SELECT * FROM " + table + " WHERE owner_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
    );
    expect(query.bindings).toEqual([
      "owner-session",
      "cursor-row",
      table === "predictions" ? 751 : 251,
    ]);
  });

  it("does not interpolate owner IDs, cursors or limit values into the SQL", () => {
    const owner = "owner' OR 1=1 --";
    const cursor = "x' OR 1=1 --";
    const query = buildD1TableExportQuery("matches", owner, cursor, 17);

    expect(query.sql).not.toContain(owner);
    expect(query.sql).not.toContain(cursor);
    expect(query.sql).not.toContain("17");
    expect(query.bindings).toEqual([owner, cursor, 18]);
  });

  it("rejects table-name injection using the allowlist", () => {
    expect(() => buildD1TableExportQuery("matches; DROP TABLE matches; --", "owner-1", "", 250))
      .toThrow("INVALID_TABLE");
  });

  it("rejects invalid page limits, cursors and missing owner context", () => {
    expect(() => buildD1TableExportQuery("matches", "owner-1", "", 0)).toThrow("INVALID_PAGE_LIMIT");
    expect(() => buildD1TableExportQuery("matches", "owner-1", "", 501)).toThrow("INVALID_PAGE_LIMIT");
    expect(() => buildD1TableExportQuery("matches", "owner-1", "x".repeat(129), 10)).toThrow("INVALID_CURSOR");
    expect(() => buildD1TableExportQuery("matches", "owner-1", "bad\u0000cursor", 10)).toThrow("INVALID_CURSOR");
    expect(() => buildD1TableExportQuery("matches", " ", "", 10)).toThrow("OWNER_REQUIRED");
  });
});
