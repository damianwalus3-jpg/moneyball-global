import { describe, expect, it } from "vitest";
import { chunkD1PendingResultMatchIds } from "./d1-automatic-results-sync";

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
