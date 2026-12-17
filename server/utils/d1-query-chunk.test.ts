import { describe, expect, it } from "vitest";
import {
  chunkD1QueryValues,
  D1_MAX_BOUND_PARAMETERS,
  D1_QUERY_CHUNK_SIZE,
  D1_QUERY_RESERVED_PARAMETERS,
} from "./d1-query-chunk";

describe("D1 coupon query parameter chunking", () => {
  it("reserves one bind slot for owner_id and never exceeds D1's 100-parameter limit", () => {
    expect(D1_QUERY_CHUNK_SIZE).toBe(99);
    expect(D1_QUERY_CHUNK_SIZE + D1_QUERY_RESERVED_PARAMETERS)
      .toBeLessThanOrEqual(D1_MAX_BOUND_PARAMETERS);
  });

  it("splits IDs into safe chunks without dropping or reordering values", () => {
    const ids = Array.from({ length: 205 }, (_, index) => "match-" + index);
    const chunks = chunkD1QueryValues(ids);
    expect(chunks.map((chunk) => chunk.length)).toEqual([99, 99, 7]);
    expect(chunks.flat()).toEqual(ids);
    expect(chunks.every((chunk) =>
      chunk.length + D1_QUERY_RESERVED_PARAMETERS <= D1_MAX_BOUND_PARAMETERS
    )).toBe(true);
  });

  it("handles empty and short ID lists", () => {
    expect(chunkD1QueryValues([])).toEqual([]);
    expect(chunkD1QueryValues(["one", "two"])).toEqual([["one", "two"]]);
  });
});
