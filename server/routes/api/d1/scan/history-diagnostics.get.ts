import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin, type D1DatabaseBinding, type D1Result, type D1Statement } from "../../../../utils/d1-auth";

interface ProbeStep {
  ok: boolean;
  error: string | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 300) : "UNKNOWN_D1_ERROR";
}

async function runHistoryForeignKeyProbe(db: D1DatabaseBinding, ownerId: string) {
  const matchId = "mb-fk-probe-match-" + crypto.randomUUID();
  const resultMatchId = "mb-fk-probe-result-match-" + crypto.randomUUID();
  const resultId = "mb-fk-probe-result-" + crypto.randomUUID();
  const now = new Date().toISOString();
  const kickoffDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now));
  const diagnosticSource = "API-Football-Global-History-DIAGNOSTIC";

  const prepareMatch = (id: string, externalId: string): D1Statement =>
    db.prepare(
      "INSERT INTO matches (id,owner_id,scan_run_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status,created_at,updated_at,league,kickoff_date) VALUES (?,?,NULL,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).bind(
      id,
      ownerId,
      externalId,
      diagnosticSource,
      "D1 FK diagnostic",
      "D1 diagnostic",
      "men",
      "D1 diagnostic home",
      "D1 diagnostic away",
      now,
      "finished",
      now,
      now,
      "D1 FK diagnostic",
      kickoffDate,
    );

  const matchProbe: ProbeStep = { ok: false, error: null };
  try {
    const statements = await db.batch([
      prepareMatch(matchId, matchId),
      db.prepare("DELETE FROM matches WHERE owner_id=? AND id=?").bind(ownerId, matchId),
    ]);
    if (statements.length !== 2 || statements.some((row: D1Result) => row.success !== true)) {
      throw new Error("D1_MATCH_PROBE_BATCH_INCOMPLETE");
    }
    matchProbe.ok = true;
  } catch (error) {
    matchProbe.error = errorMessage(error);
  }

  const resultProbe: ProbeStep = { ok: false, error: null };
  if (matchProbe.ok) {
    try {
      const statements = await db.batch([
        prepareMatch(resultMatchId, resultMatchId),
        db.prepare(
          "INSERT INTO match_results (id,owner_id,match_id,home_score,away_score,outcome_1x2,verified,source,finished_at,verified_at,created_at,home_goals,away_goals) VALUES (?,?,?,?,?,?,1,?,?,?,?,?,?)",
        ).bind(
          resultId,
          ownerId,
          resultMatchId,
          1,
          0,
          "1",
          diagnosticSource,
          now,
          now,
          now,
          1,
          0,
        ),
        db.prepare("DELETE FROM match_results WHERE owner_id=? AND id=?").bind(ownerId, resultId),
        db.prepare("DELETE FROM matches WHERE owner_id=? AND id=?").bind(ownerId, resultMatchId),
      ]);
      if (statements.length !== 4 || statements.some((row: D1Result) => row.success !== true)) {
        throw new Error("D1_MATCH_RESULT_PROBE_BATCH_INCOMPLETE");
      }
      resultProbe.ok = true;
    } catch (error) {
      resultProbe.error = errorMessage(error);
    }
  } else {
    resultProbe.error = "SKIPPED_MATCH_PROBE_FAILED";
  }

  const [remainingMatches, remainingResults] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS count FROM matches WHERE id IN (?,?)")
      .bind(matchId, resultMatchId).first<{ count: number }>(),
    db.prepare("SELECT COUNT(*) AS count FROM match_results WHERE id=?")
      .bind(resultId).first<{ count: number }>(),
  ]);

  return {
    requested: true,
    transactional: true,
    description: "Synthetic rows are inserted and deleted inside the same atomic D1 batch; no diagnostic rows should remain.",
    matches_insert_delete: matchProbe,
    match_results_insert_delete: resultProbe,
    remaining_probe_matches: Number(remainingMatches?.count ?? 0),
    remaining_probe_results: Number(remainingResults?.count ?? 0),
    cleanup_ok: Number(remainingMatches?.count ?? 0) === 0 && Number(remainingResults?.count ?? 0) === 0,
  };
}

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
        diagnosticErrors[label] = errorMessage(error);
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
        diagnosticErrors[label] = errorMessage(error);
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
    const url = new URL(request.url);
    const fkProbe = url.searchParams.get("probe") === "1"
      ? await runHistoryForeignKeyProbe(db, user.id)
      : null;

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
      fk_write_probe: fkProbe,
    });
  } catch (error) {
    return jsonResponse({
      ok: false,
      error: "HISTORY_DIAGNOSTICS_FAILED",
      message: errorMessage(error),
    }, 503);
  }
});
