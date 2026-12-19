import { defineHandler } from "nitro";
import { shouldSkipArchiveRetry } from "../../../../utils/d1-european-archive-retry";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
} from "../../../../utils/d1-auth";

const FIRST_SEASON = 2024;

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB;
  if (!env || !db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const requestBody: unknown = await request.clone().json().catch(() => null);
  const retryFailed = Boolean(requestBody && typeof requestBody === "object"
    && !Array.isArray(requestBody) && (requestBody as Record<string, unknown>)["retry_failed"] === true);
  const apiTransportReady = Boolean(env.API_FOOTBALL_API_KEY || env.API_FOOTBALL_KEY || (env.API_FOOTBALL_PROXY_URL && env.API_FOOTBALL_PROXY_TOKEN && env.API_FOOTBALL_PROXY_TOKEN.length >= 32));
  if (!apiTransportReady) return jsonResponse({ ok: false, error: "API_FOOTBALL_SERVER_TRANSPORT_NOT_CONFIGURED" }, 503);

  const currentYear = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Brussels",
    year: "numeric",
  }).format(new Date()));
  const now = new Date().toISOString();
  const catalogMaxAge = 7 * 24 * 60 * 60 * 1000;

  try {
    let queuedCatalogs = 0;
    for (let season = FIRST_SEASON; season <= currentYear; season += 1) {
      const existing = await db.prepare(
        "SELECT status,last_synced_at,next_attempt_at FROM mb_european_archive_catalog WHERE season=? LIMIT 1",
      ).bind(season).first<{ status: string; last_synced_at: string | null; next_attempt_at: string | null }>();
      const lastSynced = Date.parse(String(existing?.last_synced_at ?? ""));
      const freshComplete = existing?.status === "complete" &&
        Number.isFinite(lastSynced) && Date.now() - lastSynced < catalogMaxAge;
      if (freshComplete || shouldSkipArchiveRetry(existing?.status, existing?.next_attempt_at, new Date(now), retryFailed)) continue;

      await db.prepare(
        "INSERT INTO mb_european_archive_catalog " +
        "(season,status,next_page,pages_total,leagues_seen,leagues_imported,last_synced_at,next_attempt_at,last_error_code,created_at,updated_at) " +
        "VALUES (?,'queued',1,0,0,0,NULL,NULL,NULL,?,?) " +
        "ON CONFLICT(season) DO UPDATE SET status='queued',next_page=1,pages_total=0," +
        "leagues_seen=0,leagues_imported=0,last_synced_at=NULL,next_attempt_at=NULL,last_error_code=NULL,last_error_detail=NULL,updated_at=excluded.updated_at",
      ).bind(season, now, now).run();
      queuedCatalogs += 1;
    }

    // An explicit retry action may override the importer backoff, but normal
    // "create/resume" clicks must respect the provider retry window.
    const fixtureRetrySql = retryFailed
      ? "UPDATE mb_european_archive_seasons SET status='queued',next_attempt_at=NULL,last_error_code=NULL,last_error_detail=NULL,updated_at=? WHERE archive_source='API-Football' AND status='error'"
      : "UPDATE mb_european_archive_seasons SET status='queued',next_attempt_at=NULL,last_error_code=NULL,last_error_detail=NULL,updated_at=? WHERE archive_source='API-Football' AND status='error' AND (next_attempt_at IS NULL OR next_attempt_at<=?)";
    const standingsRetrySql = retryFailed
      ? "UPDATE mb_european_archive_seasons SET standings_status='queued',standings_next_attempt_at=NULL,standings_last_error_code=NULL,standings_last_error_detail=NULL,updated_at=? WHERE archive_source='API-Football' AND standings_status='error'"
      : "UPDATE mb_european_archive_seasons SET standings_status='queued',standings_next_attempt_at=NULL,standings_last_error_code=NULL,standings_last_error_detail=NULL,updated_at=? WHERE archive_source='API-Football' AND standings_status='error' AND (standings_next_attempt_at IS NULL OR standings_next_attempt_at<=?)";
    if (retryFailed) {
      await db.prepare(fixtureRetrySql).bind(now).run();
      await db.prepare(standingsRetrySql).bind(now).run();
    } else {
      await db.prepare(fixtureRetrySql).bind(now, now).run();
      await db.prepare(standingsRetrySql).bind(now, now).run();
    }

    const pending = await db.prepare(
      "SELECT COUNT(*) AS count FROM mb_european_archive_seasons WHERE status IN ('queued','running','partial') OR standings_status IN ('queued','error')",
    ).first<{ count: number }>();

    return jsonResponse({
      ok: true,
      range_start: FIRST_SEASON,
      range_end: currentYear,
      queued_catalogs: queuedCatalogs,
      pending_league_seasons: Number(pending?.count ?? 0),
      retry_failed_requested: retryFailed,
      message: retryFailed
        ? "Błędne pozycje zostały ponownie dodane do kolejki. Import ruszy w najbliższym zadaniu cyklicznym."
        : "Katalog sezonów został dodany do kolejki. Import danych ruszy automatycznie w zadaniu cyklicznym.",
    });
  } catch {
    return jsonResponse({ ok: false, error: "EUROPEAN_ARCHIVE_QUEUE_FAILED" }, 503);
  }
});
