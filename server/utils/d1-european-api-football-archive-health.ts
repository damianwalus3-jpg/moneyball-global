import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";
import type { D1DatabaseBinding } from "./d1-auth";
import {
  EUROPEAN_ARCHIVE_API_REQUEST_GAP_MS,
  EUROPEAN_ARCHIVE_API_REQUESTS_PER_RUN,
  EUROPEAN_ARCHIVE_CRON,
} from "./d1-european-season-archive";

type ArchiveHealthRow = Record<string, unknown>;

function count(rows: ArchiveHealthRow[], status: string): number {
  return rows
    .filter(row => String(row.status ?? "") === status)
    .reduce((total, row) => total + Number(row.seasons ?? 0), 0);
}

function sum(rows: ArchiveHealthRow[], key: string): number {
  return rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
}

function latestTimestamp(values: unknown[]): string | null {
  const valid = values
    .map(value => String(value ?? ""))
    .filter(value => Number.isFinite(Date.parse(value)));
  return valid.sort().at(-1) ?? null;
}

/**
 * Public-safe aggregate view of the API-Football shared archive, filtered to
 * geographic Europe. The importer also serves a small approved GLOBAL scope,
 * so its request ceiling is shared even though these counters are Europe-only.
 * No owner IDs, fixture IDs, API keys or raw provider errors are returned.
 */
export async function readD1EuropeanApiFootballArchiveHealth(
  db: D1DatabaseBinding | undefined,
): Promise<Record<string, unknown>> {
  const base = {
    source: "API-Football",
    history_start_at: "2025-01-01T00:00:00.000Z",
    cron: EUROPEAN_ARCHIVE_CRON,
    requests_per_run: EUROPEAN_ARCHIVE_API_REQUESTS_PER_RUN,
    request_gap_ms: EUROPEAN_ARCHIVE_API_REQUEST_GAP_MS,
    daily_request_ceiling: EUROPEAN_ARCHIVE_API_REQUESTS_PER_RUN * 4 * 24,
    request_budget_shared_with_approved_global_archive: true,
  };
  if (!db) return { ...base, status: "unavailable" };

  try {
    const [seasonResult, fixtureResult, failedResult] = await Promise.all([
      db.prepare(
        "SELECT country,status,is_current,COUNT(*) AS seasons," +
        "SUM(fixtures_count) AS fixtures_count,MAX(last_synced_at) AS last_synced_at " +
        "FROM mb_european_archive_seasons WHERE archive_source='API-Football' " +
        "GROUP BY country,status,is_current",
      ).all<ArchiveHealthRow>(),
      db.prepare(
        "SELECT s.country,COUNT(*) AS fixtures_count," +
        "SUM(CASE WHEN UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN') " +
        "AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL THEN 1 ELSE 0 END) AS results_count," +
        "MAX(f.fetched_at) AS last_saved_at " +
        "FROM mb_european_archive_fixtures f INNER JOIN mb_european_archive_seasons s " +
        "ON s.league_id=f.league_id AND s.season=f.season " +
        "WHERE f.source='API-Football' AND s.archive_source='API-Football' " +
        "GROUP BY s.country",
      ).all<ArchiveHealthRow>(),
      db.prepare(
        "SELECT season,country,league_name,last_error_code " +
        "FROM mb_european_archive_seasons WHERE archive_source='API-Football' AND status='error' " +
        "ORDER BY season DESC,country,league_name",
      ).all<ArchiveHealthRow>(),
    ]);

    const europeanSeasons = (seasonResult.results ?? []).filter(row =>
      isGeographicEuropeCountry(String(row.country ?? "")),
    );
    const europeanFixtures = (fixtureResult.results ?? []).filter(row =>
      isGeographicEuropeCountry(String(row.country ?? "")),
    );
    const europeanFailures = (failedResult.results ?? []).filter(row =>
      isGeographicEuropeCountry(String(row.country ?? "")),
    );

    const total = sum(europeanSeasons, "seasons");
    const complete = count(europeanSeasons, "complete");
    const queued = count(europeanSeasons, "queued");
    const running = count(europeanSeasons, "running");
    const failed = count(europeanSeasons, "error");
    const unsupported = count(europeanSeasons, "unsupported");
    const latestImport = latestTimestamp([
      ...europeanSeasons.map(row => row.last_synced_at),
      ...europeanFixtures.map(row => row.last_saved_at),
    ]);
    const status = total === 0 ? "not_started"
      : queued > 0 || running > 0 ? "active"
      : failed > 0 || unsupported > 0 ? "partial"
      : "complete";

    return {
      ...base,
      status,
      geographic_scope: "Europe",
      league_seasons: total,
      complete_league_seasons: complete,
      queued_league_seasons: queued,
      running_league_seasons: running,
      failed_league_seasons: failed,
      unsupported_league_seasons: unsupported,
      current_league_seasons: europeanSeasons
        .filter(row => Number(row.is_current ?? 0) === 1)
        .reduce((totalCount, row) => totalCount + Number(row.seasons ?? 0), 0),
      current_complete_league_seasons: europeanSeasons
        .filter(row => Number(row.is_current ?? 0) === 1 && String(row.status ?? "") === "complete")
        .reduce((totalCount, row) => totalCount + Number(row.seasons ?? 0), 0),
      imported_fixtures: sum(europeanFixtures, "fixtures_count"),
      imported_results: sum(europeanFixtures, "results_count"),
      last_import_at: latestImport,
      failed_seasons: europeanFailures.slice(0, 10).map(row => ({
        season: Number(row.season ?? 0),
        country: String(row.country ?? "").slice(0, 100),
        competition: String(row.league_name ?? "").slice(0, 120),
        error_code: String(row.last_error_code ?? "UNKNOWN").slice(0, 80),
      })),
    };
  } catch {
    return { ...base, status: "unavailable" };
  }
}
