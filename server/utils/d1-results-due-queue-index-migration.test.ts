import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("D1 API-Football due-result queue index", () => {
  const migration = readFileSync(
    "cloudflare/migrations/0023_api_football_due_queue_index.sql",
    "utf8",
  );

  it("adds a partial source/kickoff index matching the scheduled due queue filter", () => {
    expect(migration).toContain("matches_api_football_due_kickoff_idx");
    expect(migration).toContain("ON matches(kickoff_at, id, owner_id)");
    expect(migration).toContain("WHERE source = 'API-Football' AND external_id GLOB '[0-9]*'");
    expect(migration).not.toContain("DROP TABLE");
    expect(migration).not.toContain("DELETE FROM");
  });
});
