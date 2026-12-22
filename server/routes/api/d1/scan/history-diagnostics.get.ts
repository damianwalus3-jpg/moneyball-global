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

    // D1 intentionally restricts some SQLite functions and PRAGMAs. Keep every
    // diagnostic independent so one unsupported read cannot hide the others.
    const diagnosticErrors: Record<string, string> = {};
    const readAll = async <T>(
      label: string,
      sql: string,
      values: (string | number | null)[] = [],
    ): Promise<T[]> => {
      try {
        const statement = db.prepare(sql);
        const result = values.length
          ? await statement.bind(...values).all<T>()
          : await statement.all<T>();
        return result.results ?? [];
      } catch (error) {
        diagnosticErrors[label] = error instanceof Error ? error.message.slice(0, 250) : "UNKNOWN_D1_READ_ERROR";
        return [];
      }
    };
    const readFirst = async <T>(
      label: string,
      sql: string,
      values: (string | number | null)[] = [],
    ): Promise<T | null> => {
      try {
        const statement = db.prepare(sql);
        return values.length
          ? await statement.bind(...values).first<T>()
          : await statement.first<T>();
      } catch (error) {
        diagnosticErrors[label] = error instanceof Error ? error.message.slice(0, 250) : "UNKNOWN_D1_READ_ERROR";
        return null;
      }
    };

    const [
      owner,
      latestScans,
      historyMatches,
      historyResults,
      matchForeignKeys,
      resultForeignKeys,
      foreignKeyCheck,
      foreignKeysState,
      matchesColumns,
      resultColumns,
      relatedTriggers,
    ] = await Promise.all([
      readFirst<{ count: number }>("owner_lookup", "SELECT COUNT(*) AS count FROM app_users WHERE id=?", [user.id]),
      readAll<Record<string, unknown>>("latest_scans", "SELECT id,scan_date,source,started_at,completed_at,status,notes FROM scan_runs WHERE owner_id=? ORDER BY started_at DESC LIMIT 3", [user.id]),
      readFirst<{ count: number }>("global_history_matches_count", "SELECT COUNT(*) AS count FROM matches WHERE owner_id=? AND source='API-Football-Global-History'", [user.id]),
      readFirst<{ count: number }>("global_history_results_count", "SELECT COUNT(*) AS count FROM match_results WHERE owner_id=? AND source='API-Football-Global-History'", [user.id]),
      readAll<Record<string, unknown>>("matches_foreign_keys", "PRAGMA foreign_key_list(matches)"),
      readAll<Record<string, unknown>>("match_results_foreign_keys", "PRAGMA foreign_key_list(match_results)"),
      readAll<Record<string, unknown>>("foreign_key_check", "PRAGMA foreign_key_check"),
      readAll<Record<string, unknown>>("foreign_keys_state", "PRAGMA foreign_keys"),
      readAll<Record<string, unknown>>("matches_columns", "PRAGMA table_info(matches)"),
      readAll<Record<string, unknown>>("match_results_columns", "PRAGMA table_info(match_results)"),
      readAll<Record<string, unknown>>(
        "related_triggers",
        "SELECT name,tbl_name,sql FROM sqlite_master WHERE type='trigger' AND tbl_name IN ('matches','match_results') ORDER BY tbl_name,name",
      ),
    ]);

    const foreignKeysRow = foreignKeysState[0] ?? {};
    const foreignKeysValue = foreignKeysRow["foreign_keys"];
    return jsonResponse({
      ok: Object.keys(diagnosticErrors).length === 0,
      diagnostic_only: true,
      no_provider_requests_made: true,
      owner_exists: Number(owner?.count ?? 0) === 1,
      global_history_match_count: Number(historyMatches?.count ?? 0),
      global_history_result_count: Number(historyResults?.count ?? 0),
      latest_scans: latestScans,
      matches_foreign_keys: matchForeignKeys,
      match_results_foreign_keys: resultForeignKeys,
      foreign_key_violations: foreignKeyCheck,
      foreign_key_violation_count: foreignKeyCheck.length,
      foreign_keys_enabled: foreignKeysValue == null ? null : Number(foreignKeysValue) === 1,
      matches_columns: matchesColumns,
      match_results_columns: resultColumns,
      related_triggers: relatedTriggers,
      diagnostic_errors: diagnosticErrors,
      diagnostics_complete: Object.keys(diagnosticErrors).length === 0,
    });
  } catch (error) {
    return jsonResponse({
      ok: false,
      error: "HISTORY_DIAGNOSTICS_FAILED",
      message: error instanceof Error ? error.message.slice(0, 250) : "UNKNOWN_ERROR",
    }, 503);
  }
});
