import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
} from "../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  const db = env?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  try {
    const [catalog, seasons, fixtures, standings, failures, catalogCounts, xgStats] = await Promise.all([
      db.prepare(
        "SELECT season,status,next_page,pages_total,leagues_seen,leagues_imported,last_synced_at,last_error_code,last_error_detail,next_attempt_at " +
        "FROM mb_european_archive_catalog ORDER BY season DESC",
      ).all<Record<string, unknown>>(),
      db.prepare(
        "SELECT season,archive_source,COUNT(*) AS league_seasons," +
        "SUM(CASE WHEN status='complete' THEN 1 ELSE 0 END) AS complete," +
        "SUM(CASE WHEN status IN ('queued','running','partial') OR standings_status IN ('queued','error') THEN 1 ELSE 0 END) AS pending," +
        "SUM(CASE WHEN status='error' OR standings_status='error' THEN 1 ELSE 0 END) AS errors," +
        "SUM(CASE WHEN standings_status='complete' THEN 1 ELSE 0 END) AS standings_complete," +
        "SUM(CASE WHEN status='unsupported' OR standings_status='unsupported' THEN 1 ELSE 0 END) AS unsupported," +
        "SUM(fixtures_count) AS fixtures_count,MAX(last_synced_at) AS last_synced_at " +
        "FROM mb_european_archive_seasons GROUP BY season,archive_source ORDER BY season DESC,archive_source",
      ).all<Record<string, unknown>>(),
      db.prepare(
        "SELECT COUNT(*) AS fixtures_count," +
        "SUM(CASE WHEN home_score IS NOT NULL AND away_score IS NOT NULL THEN 1 ELSE 0 END) AS results_count," +
        "MAX(fetched_at) AS last_saved_at FROM mb_european_archive_fixtures",
      ).first<Record<string, unknown>>(),
      db.prepare(
        "SELECT COUNT(*) AS standings_count FROM mb_european_archive_standings",
      ).first<Record<string, unknown>>(),
      db.prepare(
        "SELECT season,archive_source,league_id,league_name,country,status,last_error_code,last_error_detail,next_attempt_at," +
        "standings_status,standings_last_error_code,standings_last_error_detail,standings_next_attempt_at " +
        "FROM mb_european_archive_seasons " +
        "WHERE status='error' OR standings_status='error' " +
        "ORDER BY season DESC,country,league_name LIMIT 30",
      ).all<Record<string, unknown>>(),
      db.prepare(
        "SELECT " +
        "(SELECT COUNT(*) FROM mb_european_archive_fixtures f WHERE f.source='API-Football' AND f.season>=2024 AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN') AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL AND f.home_team_id IS NOT NULL AND f.away_team_id IS NOT NULL) AS eligible_fixtures," +
        "(SELECT COUNT(*) FROM mb_european_archive_fixture_stats) AS checked_fixtures," +
        "(SELECT COUNT(*) FROM mb_european_archive_fixture_stats WHERE status='available' AND home_expected_goals IS NOT NULL AND away_expected_goals IS NOT NULL) AS available," +
        "(SELECT COUNT(*) FROM mb_european_archive_fixture_stats WHERE status='partial') AS partial," +
        "(SELECT COUNT(*) FROM mb_european_archive_fixture_stats WHERE status='no_data') AS no_data," +
        "(SELECT COUNT(*) FROM mb_european_archive_fixture_stats WHERE status='error') AS errors," +
        "(SELECT MAX(fetched_at) FROM mb_european_archive_fixture_stats) AS last_checked_at",
      ).first<Record<string, unknown>>(),
      db.prepare(
        "SELECT SUM(CASE WHEN status IN ('queued','running') THEN 1 ELSE 0 END) AS pending," +
        "SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) AS errors," +
        "SUM(CASE WHEN status='complete' THEN 1 ELSE 0 END) AS complete " +
        "FROM mb_european_archive_catalog",
      ).first<Record<string, unknown>>(),
    ]);
    return jsonResponse({
      ok: true,
      range_start: 2024,
      range_end: Number(new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Brussels", year: "numeric" }).format(new Date())),
      catalog: catalog.results ?? [],
      seasons: seasons.results ?? [],
      errors: failures.results ?? [],
      totals: {
        league_seasons: (seasons.results ?? []).reduce((sum, row) => sum + Number(row["league_seasons"] ?? 0), 0),
        complete: (seasons.results ?? []).reduce((sum, row) => sum + Number(row["complete"] ?? 0), 0),
        standings_complete: (seasons.results ?? []).reduce((sum, row) => sum + Number(row["standings_complete"] ?? 0), 0),
        catalog_pending: Number(catalogCounts?.["pending"] ?? 0),
        catalog_errors: Number(catalogCounts?.["errors"] ?? 0),
        catalog_complete: Number(catalogCounts?.["complete"] ?? 0),
        pending: (seasons.results ?? []).reduce((sum, row) => sum + Number(row["pending"] ?? 0), 0) +
          Number(catalogCounts?.["pending"] ?? 0),
        errors: (seasons.results ?? []).reduce((sum, row) => sum + Number(row["errors"] ?? 0), 0) +
          Number(catalogCounts?.["errors"] ?? 0),
        unsupported: (seasons.results ?? []).reduce((sum, row) => sum + Number(row["unsupported"] ?? 0), 0),
        fixtures_count: Number(fixtures?.["fixtures_count"] ?? 0),
        standings_count: Number(standings?.["standings_count"] ?? 0),
        results_count: Number(fixtures?.["results_count"] ?? 0),
        last_saved_at: fixtures?.["last_saved_at"] ?? null,
        xg_eligible_fixtures: Number(xgStats?.["eligible_fixtures"] ?? 0),
        xg_checked_fixtures: Number(xgStats?.["checked_fixtures"] ?? 0),
        xg_available: Number(xgStats?.["available"] ?? 0),
        xg_partial: Number(xgStats?.["partial"] ?? 0),
        xg_no_data: Number(xgStats?.["no_data"] ?? 0),
        xg_errors: Number(xgStats?.["errors"] ?? 0),
        xg_remaining: Math.max(0, Number(xgStats?.["eligible_fixtures"] ?? 0) - Number(xgStats?.["checked_fixtures"] ?? 0)),
        xg_coverage_percent: Number(xgStats?.["eligible_fixtures"] ?? 0) > 0
          ? Math.round((Number(xgStats?.["available"] ?? 0) / Number(xgStats?.["eligible_fixtures"] ?? 0)) * 1000) / 10
          : null,
        xg_last_checked_at: xgStats?.["last_checked_at"] ?? null,
      },
    });
  } catch {
    return jsonResponse({ ok: false, error: "ARCHIVE_SCHEMA_NOT_READY" }, 503);
  }
});
