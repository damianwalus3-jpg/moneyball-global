import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("D1 pending prediction settlement expression index", () => {
  const prior = readFileSync(
    "cloudflare/migrations/0024_predictions_pending_match_coverage_idx.sql",
    "utf8",
  );
  const migration = readFileSync(
    "cloudflare/migrations/0025_predictions_settlement_match_coverage_idx.sql",
    "utf8",
  );

  it("replaces the partial index with the exact normalized status expression and match lookup", () => {
    expect(prior).toContain("predictions_pending_match_coverage_idx");
    expect(migration).toContain("DROP INDEX IF EXISTS predictions_pending_match_coverage_idx");
    expect(migration).toContain("predictions_settlement_match_coverage_idx");
    expect(migration).toContain(
      "ON predictions(lower(COALESCE(settlement_status, 'pending')), match_id, data_coverage)",
    );
    expect(migration).not.toContain("DROP TABLE");
    expect(migration).not.toContain("DELETE FROM");
  });
});
