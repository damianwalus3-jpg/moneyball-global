import { describe, expect, it } from "vitest";
import {
  mergePredictionPages,
  predictionShardForUuid,
  type PredictionHistoryRow,
} from "../../server/utils/d1-shards";

describe("free D1 prediction sharding", () => {
  it("uses the first UUID nibble parity for stable shard routing", () => {
    expect(predictionShardForUuid("0abcdef0-0000-4000-8000-000000000001")).toBe("predictions_a");
    expect(predictionShardForUuid("8abcdef0-0000-4000-8000-000000000001")).toBe("predictions_a");
    expect(predictionShardForUuid("1abcdef0-0000-4000-8000-000000000001")).toBe("predictions_b");
    expect(predictionShardForUuid("fabcdef0-0000-4000-8000-000000000001")).toBe("predictions_b");
    expect(predictionShardForUuid("Aabcdef0-0000-4000-8000-000000000001")).toBe("predictions_a");
  });

  it("rejects malformed UUIDs rather than assigning a random shard", () => {
    expect(() => predictionShardForUuid("not-a-uuid")).toThrow("Invalid UUID");
  });

  it("merges, de-duplicates and sorts three database pages consistently", () => {
    const main: PredictionHistoryRow[] = [
      { id: "00000000-0000-4000-8000-000000000001", created_at: "2026-12-16T09:00:00.000Z" },
      { id: "00000000-0000-4000-8000-000000000003", created_at: "2026-12-16T08:00:00.000Z" },
    ];
    const shardA: PredictionHistoryRow[] = [
      { id: "00000000-0000-4000-8000-000000000002", created_at: "2026-12-16T09:30:00.000Z" },
      { id: "00000000-0000-4000-8000-000000000001", created_at: "2026-12-16T09:00:00.000Z" },
    ];
    const shardB: PredictionHistoryRow[] = [
      { id: "00000000-0000-4000-8000-000000000004", created_at: "2026-12-16T07:00:00.000Z" },
    ];

    const page = mergePredictionPages([main, shardA, shardB], 3);
    expect(page.rows.map((row) => row.id)).toEqual([
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000003",
    ]);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toBe("2026-12-16T08:00:00.000Z|00000000-0000-4000-8000-000000000003");
  });

  it("returns no cursor when the merged page is complete", () => {
    const page = mergePredictionPages(
      [[{ id: "00000000-0000-4000-8000-000000000001", created_at: "2026-12-16T09:00:00.000Z" }]],
      10,
    );
    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeNull();
  });
});
