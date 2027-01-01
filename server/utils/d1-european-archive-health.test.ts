import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding, D1Statement } from "./d1-auth";
import { readD1EuropeanArchiveHealthSummary } from "./d1-european-archive-health";

describe("public-safe European archive health summary", () => {
  it("reports catalogue, season, coverage and verified-result counts without source identities", async () => {
    const queries: string[] = [];
    const db = {
      prepare(query: string) {
        queries.push(query);
        return {
          bind() { return this; },
          async first<T>() {
            if (query.includes("mb_european_archive_catalog")) {
              return { total: 3, complete: 2, queued: 1, errors: 0 } as T;
            }
            if (query.includes("mb_european_archive_seasons")) {
              return {
                total: 68, distinct_leagues: 68, complete: 50, queued: 10,
                running: 1, partial: 2, errors: 1, unsupported: 1, current_pending: 9,
                fixtures_supported: 62, fixtures_unsupported: 4, fixtures_unknown: 2,
              } as T;
            }
            if (query.includes("mb_european_archive_fixtures")) {
              return { fixtures: 12000, results: 11800 } as T;
            }
            throw new Error("Unexpected health query");
          },
        } as unknown as D1Statement;
      },
      async batch() { return []; },
    } as unknown as D1DatabaseBinding;

    const result = await readD1EuropeanArchiveHealthSummary(db);
    expect(result).toEqual({
      status: "ready",
      min_season: 2024,
      import_cron: "5,20,35,50 * * * *",
      requests_per_run: 8,
      daily_request_ceiling: 768,
      catalog_seasons: 3,
      catalog_complete: 2,
      catalog_queued: 1,
      catalog_errors: 0,
      league_seasons: 68,
      distinct_leagues: 68,
      seasons_complete: 50,
      seasons_queued: 10,
      seasons_running: 1,
      seasons_partial: 2,
      seasons_error: 1,
      seasons_unsupported: 1,
      current_seasons_pending: 9,
      seasons_with_fixture_coverage: 62,
      seasons_without_fixture_coverage: 4,
      seasons_fixture_coverage_unknown: 2,
      fixtures_imported: 12000,
      verified_results_imported: 11800,
    });
    expect(queries).toHaveLength(3);
    expect(queries.join("\n")).toMatch(/archive_source='API-Football'/);
    expect(queries.join("\n")).not.toMatch(/owner_id|app_users|api_key|team_name|fixture_id/i);
  });

  it("returns an unavailable zero-count summary when D1 is absent or unreadable", async () => {
    expect(await readD1EuropeanArchiveHealthSummary(undefined)).toMatchObject({
      status: "unavailable",
      requests_per_run: 8,
      daily_request_ceiling: 768,
      league_seasons: 0,
      verified_results_imported: 0,
    });
    const broken = {
      prepare() {
        return {
          bind() { return this; },
          async first() { throw new Error("private D1 error detail"); },
        };
      },
      async batch() { return []; },
    } as unknown as D1DatabaseBinding;
    const result = await readD1EuropeanArchiveHealthSummary(broken);
    expect(result.status).toBe("unavailable");
    expect(JSON.stringify(result)).not.toContain("private D1 error detail");
  });
});
