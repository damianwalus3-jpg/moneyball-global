import { describe, expect, it } from "vitest";
import { latestD1MatchPredictions } from "./d1-match-page";

describe("D1 match-page shard prediction merge", () => {
  it("keeps the newest match/market/selection row regardless of database order", () => {
    const rows = [
      { id: "main-old", match_id: "match-1", market: "1X2", selection: "1", created_at: "2026-12-17T08:00:00.000Z" },
      { id: "main-other", match_id: "match-1", market: "1X2", selection: "X", created_at: "2026-12-17T08:02:00.000Z" },
      { id: "shard-a-new", match_id: "match-1", market: "1X2", selection: "1", created_at: "2026-12-17T09:00:00.000Z" },
      { id: "shard-b", match_id: "match-2", market: "GOALS", selection: "OVER_2.5", created_at: "2026-12-17T08:30:00.000Z" },
    ];

    expect(latestD1MatchPredictions(rows).map((row) => row["id"])).toEqual([
      "shard-a-new",
      "shard-b",
      "main-other",
    ]);
  });

  it("uses a deterministic id tie-breaker and treats missing dates as oldest", () => {
    const rows = [
      { id: "oldest", match_id: "m", market: "GOALS", selection: "UNDER_2.5" },
      { id: "a", match_id: "m", market: "GOALS", selection: "UNDER_2.5", created_at: "2026-12-17T08:00:00.000Z" },
      { id: "z", match_id: "m", market: "GOALS", selection: "UNDER_2.5", created_at: "2026-12-17T08:00:00.000Z" },
    ];

    expect(latestD1MatchPredictions(rows).map((row) => row["id"])).toEqual(["z"]);
  });
});
