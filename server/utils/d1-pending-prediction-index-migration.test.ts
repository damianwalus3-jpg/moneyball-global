import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("D1 pending prediction result-queue index", () => {
  const migration = readFileSync(
    "cloudflare/migrations/0024_predictions_pending_match_coverage_idx.sql",
    "utf8",
  );

  it("adds a partial index for pending match IDs and JSON scope coverage", () => {
    expect(migration).toContain("predictions_pending_match_coverage_idx");
    expect(migration).toContain("ON predictions(match_id, data_coverage)");
    expect(migration).toContain("match_id IS NOT NULL");
    expect(migration).toContain("lower(COALESCE(settlement_status, 'pending')) IN ('pending','open','in_play')");
    expect(migration).not.toContain("DROP TABLE");
    expect(migration).not.toContain("DELETE FROM");
  });
});
