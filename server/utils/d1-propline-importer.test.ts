import { describe, expect, it } from "vitest";
import { selectD1GlobalPropLineSportBatch } from "./d1-propline-importer";

describe("bounded GLOBAL PropLine sport round-robin", () => {
  const entries: Array<[string, number]> = [
    ["soccer_a", 1],
    ["soccer_b", 2],
    ["soccer_c", 3],
    ["soccer_d", 4],
    ["soccer_e", 5],
    ["soccer_f", 6],
    ["soccer_g", 7],
    ["soccer_h", 8],
    ["soccer_i", 9],
  ];

  it("limits each scheduled slot and advances the cursor without starving later leagues", () => {
    const first = selectD1GlobalPropLineSportBatch(entries, 6, 0);
    expect(first.entries.map(([key]) => key)).toEqual([
      "soccer_a", "soccer_b", "soccer_c", "soccer_d", "soccer_e", "soccer_f",
    ]);
    expect(first.start_cursor).toBe(0);
    expect(first.next_cursor).toBe(6);

    const second = selectD1GlobalPropLineSportBatch(entries, 6, first.next_cursor);
    expect(second.entries.map(([key]) => key)).toEqual([
      "soccer_g", "soccer_h", "soccer_i", "soccer_a", "soccer_b", "soccer_c",
    ]);
    expect(second.next_cursor).toBe(3);
  });

  it("wraps an arbitrary valid cursor and clamps oversized batches to twenty", () => {
    const wrapped = selectD1GlobalPropLineSportBatch(entries, 3, 8);
    expect(wrapped.entries.map(([key]) => key)).toEqual(["soccer_i", "soccer_a", "soccer_b"]);
    expect(wrapped.next_cursor).toBe(2);

    const all = selectD1GlobalPropLineSportBatch(entries, 100, 4);
    expect(all.entries).toHaveLength(9);
    expect(all.next_cursor).toBe(4);
  });

  it("fails closed on invalid cursors and returns an empty stable result for no sports", () => {
    const invalid = selectD1GlobalPropLineSportBatch(entries, 2, Number.NaN);
    expect(invalid.start_cursor).toBe(0);
    expect(invalid.entries.map(([key]) => key)).toEqual(["soccer_a", "soccer_b"]);

    expect(selectD1GlobalPropLineSportBatch([], 6, 0)).toEqual({
      entries: [],
      start_cursor: 0,
      next_cursor: 0,
    });
  });
});
