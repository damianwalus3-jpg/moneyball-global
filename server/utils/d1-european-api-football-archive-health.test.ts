import { describe, expect, it } from "vitest";
import type { D1DatabaseBinding } from "./d1-auth";
import { readD1EuropeanApiFootballArchiveHealth } from "./d1-european-api-football-archive-health";

describe("European API-Football archive public health", () => {
  it("reports Europe-only season and result counters without exposing raw fixture details", async () => {
    const queries: string[] = [];
    const db = {
      prepare(sql: string) {
        queries.push(sql);
        return {
          async all<T>() {
            if (sql.includes("GROUP BY country,status,is_current")) {
              return {
                success: true,
                results: [
                  { country: "Belgium", status: "complete", is_current: 1, seasons: 2, fixtures_count: 600, last_synced_at: "2026-12-30T20:00:00.000Z" },
                  { country: "Belgium", status: "queued", is_current: 0, seasons: 1, fixtures_count: 0, last_synced_at: null },
                  { country: "Germany", status: "error", is_current: 0, seasons: 1, fixtures_count: 0, last_synced_at: null },
                  { country: "United States", status: "complete", is_current: 1, seasons: 4, fixtures_count: 1200, last_synced_at: "2026-12-30T22:00:00.000Z" },
                ] as T[],
              };
            }
            if (sql.includes("GROUP BY s.country")) {
              return {
                success: true,
                results: [
                  { country: "Belgium", fixtures_count: 300, results_count: 285, last_saved_at: "2026-12-30T21:00:00.000Z" },
                  { country: "Germany", fixtures_count: 100, results_count: 90, last_saved_at: "2026-12-30T19:00:00.000Z" },
                  { country: "United States", fixtures_count: 500, results_count: 480, last_saved_at: "2026-12-30T22:00:00.000Z" },
                ] as T[],
              };
            }
            return {
              success: true,
              results: [
                { season: 2025, country: "Germany", league_name: "Bundesliga", last_error_code: "RATE_LIMIT", fixture_id: 999 },
                { season: 2025, country: "United States", league_name: "MLS", last_error_code: "HTTP_500", fixture_id: 1000 },
              ] as T[],
            };
          },
        };
      },
    } as unknown as D1DatabaseBinding;

    const result = await readD1EuropeanApiFootballArchiveHealth(db);
    expect(result).toMatchObject({
      status: "active",
      geographic_scope: "Europe",
      league_seasons: 4,
      complete_league_seasons: 2,
      queued_league_seasons: 1,
      failed_league_seasons: 1,
      current_league_seasons: 2,
      current_complete_league_seasons: 2,
      imported_fixtures: 400,
      imported_results: 375,
      daily_request_ceiling: 480,
      requests_per_run: 5,
      request_gap_ms: 500,
      failed_seasons: [
        { season: 2025, country: "Germany", competition: "Bundesliga", error_code: "RATE_LIMIT" },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("fixture_id");
    expect(queries).toHaveLength(3);
    expect(queries.every(query => query.includes("archive_source='API-Football'"))).toBe(true);
  });

  it("fails safely when the database binding is unavailable", async () => {
    expect(await readD1EuropeanApiFootballArchiveHealth(undefined)).toMatchObject({
      status: "unavailable",
      geographic_scope: undefined,
      requests_per_run: 5,
      daily_request_ceiling: 480,
    });
  });
});
