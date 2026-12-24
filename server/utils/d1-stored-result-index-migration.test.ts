import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildD1ReusableStoredResultsQueries } from "./d1-automatic-results-sync";

describe("D1 stored dual-source result replay lookup", () => {
  const initialSchema = readFileSync("cloudflare/migrations/0001_initial.sql", "utf8");
  const addMigration = readFileSync(
    "cloudflare/migrations/0021_match_results_owner_verified_match_idx.sql",
    "utf8",
  );
  const rollbackMigration = readFileSync(
    "cloudflare/migrations/0022_drop_redundant_result_replay_index.sql",
    "utf8",
  );

  it("uses the existing unique owner/match key rather than relying on an extra index", () => {
    expect(initialSchema).toContain("UNIQUE(owner_id, match_id)");
    expect(initialSchema).toContain(
      "CREATE INDEX IF NOT EXISTS match_results_owner_verified_idx ON match_results(owner_id, verified, match_id)",
    );
  });

  it("removes only the redundant index introduced by migration 0021", () => {
    expect(addMigration).toContain(
      "CREATE INDEX IF NOT EXISTS match_results_owner_verified_match_idx",
    );
    expect(rollbackMigration).toContain(
      "DROP INDEX IF EXISTS match_results_owner_verified_match_idx",
    );
    expect(rollbackMigration).not.toContain("DROP TABLE");
    expect(rollbackMigration).not.toContain("DELETE FROM");
  });

  it("keeps the replay query owner-scoped and aligned with the unique lookup key", () => {
    const [query] = buildD1ReusableStoredResultsQueries([
      { owner_id: "owner-a", id: "match-1" },
    ]);
    expect(query?.sql).toContain(
      "WHERE owner_id = ? AND verified = 1 AND match_id IN (?)",
    );
    expect(query?.bindings).toEqual(["owner-a", "match-1"]);
  });
});
