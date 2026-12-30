import type { D1DatabaseBinding } from "./d1-auth";

export interface EuropeanArchiveHealthSummary {
  status: "ready" | "unavailable";
  min_season: number;
  import_cron: string;
  requests_per_run: number;
  daily_request_ceiling: number;
  catalog_seasons: number;
  catalog_complete: number;
  catalog_queued: number;
  catalog_errors: number;
  league_seasons: number;
  distinct_leagues: number;
  seasons_complete: number;
  seasons_queued: number;
  seasons_running: number;
  seasons_partial: number;
  seasons_error: number;
  seasons_unsupported: number;
  current_seasons_pending: number;
  seasons_with_fixture_coverage: number;
  seasons_without_fixture_coverage: number;
  seasons_fixture_coverage_unknown: number;
  fixtures_imported: number;
  verified_results_imported: number;
}

interface CountRow extends Record<string, unknown> {}

function count(row: CountRow | null, key: string): number {
  const value = Number(row?.[key] ?? 0);
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/**
 * Public-safe aggregate view of the shared API-Football European archive.
 * It deliberately returns counts only: no club names, fixture IDs, account IDs,
 * raw provider errors, API keys, or user-scoped data.
 */
export async function readD1EuropeanArchiveHealthSummary(
  db: D1DatabaseBinding | undefined,
): Promise<EuropeanArchiveHealthSummary> {
  const base: EuropeanArchiveHealthSummary = {
    status: "unavailable",
    min_season: 2024,
    import_cron: "5,20,35,50 * * * *",
    requests_per_run: 8,
    daily_request_ceiling: 768,
    catalog_seasons: 0,
    catalog_complete: 0,
    catalog_queued: 0,
    catalog_errors: 0,
    league_seasons: 0,
    distinct_leagues: 0,
    seasons_complete: 0,
    seasons_queued: 0,
    seasons_running: 0,
    seasons_partial: 0,
    seasons_error: 0,
    seasons_unsupported: 0,
    current_seasons_pending: 0,
    seasons_with_fixture_coverage: 0,
    seasons_without_fixture_coverage: 0,
    seasons_fixture_coverage_unknown: 0,
    fixtures_imported: 0,
    verified_results_imported: 0,
  };
  if (!db) return base;

  try {
    const [catalog, seasons, fixtures] = await Promise.all([
      db.prepare(
        "SELECT COUNT(*) AS total," +
          "SUM(CASE WHEN status='complete' THEN 1 ELSE 0 END) AS complete," +
          "SUM(CASE WHEN status IN ('queued','running') THEN 1 ELSE 0 END) AS queued," +
          "SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) AS errors " +
          "FROM mb_european_archive_catalog WHERE season>=2024",
      ).first<CountRow>(),
      db.prepare(
        "SELECT COUNT(*) AS total,COUNT(DISTINCT league_id) AS distinct_leagues," +
          "SUM(CASE WHEN status='complete' THEN 1 ELSE 0 END) AS complete," +
          "SUM(CASE WHEN status='queued' THEN 1 ELSE 0 END) AS queued," +
          "SUM(CASE WHEN status='running' THEN 1 ELSE 0 END) AS running," +
          "SUM(CASE WHEN status='partial' THEN 1 ELSE 0 END) AS partial," +
          "SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) AS errors," +
          "SUM(CASE WHEN status='unsupported' THEN 1 ELSE 0 END) AS unsupported," +
          "SUM(CASE WHEN is_current=1 AND status IN ('queued','running','error','partial') THEN 1 ELSE 0 END) AS current_pending," +
          "SUM(CASE WHEN fixtures_coverage=1 THEN 1 ELSE 0 END) AS fixtures_supported," +
          "SUM(CASE WHEN fixtures_coverage=0 THEN 1 ELSE 0 END) AS fixtures_unsupported," +
          "SUM(CASE WHEN fixtures_coverage IS NULL THEN 1 ELSE 0 END) AS fixtures_unknown " +
          "FROM mb_european_archive_seasons WHERE archive_source='API-Football' AND season>=2024",
      ).first<CountRow>(),
      db.prepare(
        "SELECT COUNT(*) AS fixtures," +
          "SUM(CASE WHEN UPPER(TRIM(status_short)) IN ('FT','AET','PEN') " +
            "AND fulltime_home IS NOT NULL AND fulltime_away IS NOT NULL THEN 1 ELSE 0 END) AS results " +
          "FROM mb_european_archive_fixtures WHERE source='API-Football' AND season>=2024",
      ).first<CountRow>(),
    ]);

    return {
      ...base,
      status: "ready",
      catalog_seasons: count(catalog, "total"),
      catalog_complete: count(catalog, "complete"),
      catalog_queued: count(catalog, "queued"),
      catalog_errors: count(catalog, "errors"),
      league_seasons: count(seasons, "total"),
      distinct_leagues: count(seasons, "distinct_leagues"),
      seasons_complete: count(seasons, "complete"),
      seasons_queued: count(seasons, "queued"),
      seasons_running: count(seasons, "running"),
      seasons_partial: count(seasons, "partial"),
      seasons_error: count(seasons, "errors"),
      seasons_unsupported: count(seasons, "unsupported"),
      current_seasons_pending: count(seasons, "current_pending"),
      seasons_with_fixture_coverage: count(seasons, "fixtures_supported"),
      seasons_without_fixture_coverage: count(seasons, "fixtures_unsupported"),
      seasons_fixture_coverage_unknown: count(seasons, "fixtures_unknown"),
      fixtures_imported: count(fixtures, "fixtures"),
      verified_results_imported: count(fixtures, "results"),
    };
  } catch {
    return base;
  }
}
