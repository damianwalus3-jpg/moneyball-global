import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const [owner, latest, historyMatches, historyResults, matchForeignKeys, resultForeignKeys, foreignKeyCheck, foreignKeysEnabled, matchesColumns, resultColumns, relatedTriggers, databaseVersion] = await Promise.all([
      db.prepare("SELECT COUNT(*) AS count FROM app_users WHERE id=?").bind(user.id).first<{count:number}>(),
      db.prepare("SELECT id,scan_date,source,started_at,completed_at,status,notes FROM scan_runs WHERE owner_id=? ORDER BY started_at DESC LIMIT 3").bind(user.id).all<Record<string,unknown>>(),
      db.prepare("SELECT COUNT(*) AS count FROM matches WHERE owner_id=? AND source='API-Football-Global-History'").bind(user.id).first<{count:number}>(),
      db.prepare("SELECT COUNT(*) AS count FROM match_results WHERE owner_id=? AND source='API-Football-Global-History'").bind(user.id).first<{count:number}>(),
      db.prepare("PRAGMA foreign_key_list(matches)").all<Record<string,unknown>>(),
      db.prepare("PRAGMA foreign_key_list(match_results)").all<Record<string,unknown>>(),
      db.prepare("PRAGMA foreign_key_check").all<Record<string,unknown>>(),
      db.prepare("PRAGMA foreign_keys").first<Record<string,unknown>>(),
      db.prepare("PRAGMA table_info(matches)").all<Record<string,unknown>>(),
      db.prepare("PRAGMA table_info(match_results)").all<Record<string,unknown>>(),
      db.prepare("SELECT name,tbl_name,sql FROM sqlite_master WHERE type='trigger' AND tbl_name IN ('matches','match_results') ORDER BY tbl_name,name").all<Record<string,unknown>>(),
      db.prepare("SELECT sqlite_version() AS version").first<{version:string}>(),
    ]);

    return jsonResponse({
      ok: true,
      diagnostic_only: true,
      no_provider_requests_made: true,
      owner_exists: Number(owner?.count ?? 0) === 1,
      global_history_match_count: Number(historyMatches?.count ?? 0),
      global_history_result_count: Number(historyResults?.count ?? 0),
      latest_scans: latest.results ?? [],
      matches_foreign_keys: matchForeignKeys.results ?? [],
      match_results_foreign_keys: resultForeignKeys.results ?? [],
      foreign_key_violations: foreignKeyCheck.results ?? [],
      foreign_key_violation_count: (foreignKeyCheck.results ?? []).length,
      foreign_keys_enabled: Number(foreignKeysEnabled?.["foreign_keys"] ?? 0) === 1,
      matches_columns: matchesColumns.results ?? [],
      match_results_columns: resultColumns.results ?? [],
      related_triggers: relatedTriggers.results ?? [],
      sqlite_version: databaseVersion?.version ?? null,
    });
  } catch (error) {
    return jsonResponse({
      ok: false,
      error: "HISTORY_DIAGNOSTICS_FAILED",
      message: error instanceof Error ? error.message.slice(0, 250) : "UNKNOWN_ERROR",
    }, 503);
  }
});
