import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("GLOBAL owner-history exact-competition indexes", () => {
  const migration = readFileSync(
    "cloudflare/migrations/0037_global_owner_history_competition_indexes.sql",
    "utf8",
  );

  it("adds the expression indexes required by the GLOBAL per-target archive query", () => {
    expect(migration).toContain("mb_european_archive_seasons_country_competition_season_idx");
    expect(migration).toContain("ON mb_european_archive_seasons(country, lower(trim(league_name)), season, league_id)");
    expect(migration).toContain("mb_global_public_results_country_competition_season_kickoff_idx");
    expect(migration).toContain("ON mb_global_public_results(country, lower(trim(competition)), season, kickoff_at DESC)");
    expect(migration).toContain("mb_open_matchday_global_country_competition_season_kickoff_idx");
    expect(migration).toContain("ON mb_open_matchday_global_results(country, lower(trim(competition)), season, kickoff_at DESC)");
    expect(migration).toContain("IF NOT EXISTS");
    expect(migration).not.toContain("DROP TABLE");
    expect(migration).not.toContain("DELETE FROM");
  });
});
