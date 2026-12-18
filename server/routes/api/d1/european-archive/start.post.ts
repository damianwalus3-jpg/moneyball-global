import { defineHandler } from "nitro";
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
      const alreadyQueued = existing?.status === "queued" || existing?.status === "running";
      const inBackoff = existing?.status === "error" && existing.next_attempt_at && existing.next_attempt_at > now;
      if (freshComplete || alreadyQueued || inBackoff) continue;

      await db.prepare(
        "INSERT INTO mb_european_archive_catalog " +
        "(season,status,next_page,pages_total,leagues_seen,leagues_imported,last_synced_at,next_attempt_at,last_error_code,created_at,updated_at) " +
        "VALUES (?,'queued',1,0,0,0,NULL,NULL,NULL,?,?) " +
        "ON CONFLICT(season) DO UPDATE SET status='queued',next_page=1,pages_total=0," +
        "leagues_seen=0,leagues_imported=0,last_synced_at=NULL,next_attempt_at=NULL,last_error_code=NULL,updated_at=excluded.updated_at",
      ).bind(season, now, now).run();
      queuedCatalogs += 1;
    }

    // An explicit owner action may resume fixture imports that previously stopped on provider errors.
    await db.prepare(
      "UPDATE mb_european_archive_seasons SET status='queued',next_attempt_at=NULL,last_error_code=NULL,updated_at=? " +
      "WHERE status='error' AND (next_attempt_at IS NULL OR next_attempt_at<=?)",
    ).bind(now, now).run();
    await db.prepare(
      "UPDATE mb_european_archive_seasons SET standings_status='queued',standings_next_attempt_at=NULL,standings_last_error_code=NULL,updated_at=? " +
      "WHERE standings_status='error' AND (standings_next_attempt_at IS NULL OR standings_next_attempt_at<=?)",
    ).bind(now, now).run();

    const pending = await db.prepare(
      "SELECT COUNT(*) AS count FROM mb_european_archive_seasons WHERE status IN ('queued','running','partial') OR standings_status IN ('queued','error')",
    ).first<{ count: number }>();

    return jsonResponse({
      ok: true,
      range_start: FIRST_SEASON,
      range_end: currentYear,
      queued_catalogs: queuedCatalogs,
      pending_league_seasons: Number(pending?.count ?? 0),
      message: "Katalog sezonów został dodany do kolejki. Import danych ruszy automatycznie w zadaniu cyklicznym.",
    });
  } catch {
    return jsonResponse({ ok: false, error: "EUROPEAN_ARCHIVE_QUEUE_FAILED" }, 503);
  }
});
