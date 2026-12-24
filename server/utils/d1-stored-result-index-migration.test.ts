import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildD1ReusableStoredResultsQueries } from "./d1-automatic-results-sync";

describe("D1 stored dual-source result replay index", () => {
  it("adds the exact owner/verified/match composite index without replacing the date-ordered index", () => {
    const migration = readFileSync(
      "cloudflare/migrations/0021_match_results_owner_verified_match_idx.sql",
      "utf8",
    );
    expect(migration).toContain(
      "CREATE INDEX IF NOT EXISTS match_results_owner_verified_match_idx",
    );
    expect(migration).toMatch(
      /ON\\s+match_results\\s*\\(\\s*owner_id\\s*,\\s*verified\\s*,\\s*match_id\\s*\\)/i,
    );
    expect(migration).not.toContain("DROP INDEX");
    expect(migration).not.toContain("DROP TABLE");
  });

  it("keeps the replay query aligned with the index leading columns and owner isolation", () => {
    const [query] = buildD1ReusableStoredResultsQueries([
      { owner_id: "owner-a", id: "match-1" },
    ]);
    expect(query?.sql).toContain(
      "WHERE owner_id = ? AND verified = 1 AND match_id IN (?)",
    );
    expect(query?.bindings).toEqual(["owner-a", "match-1"]);
  });
});
