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
  const matchIds = [
    "mb-fk-probe-match-" + crypto.randomUUID(),
    "mb-fk-probe-match-" + crypto.randomUUID(),
  ];
  const resultIds = [
    "mb-fk-probe-result-" + crypto.randomUUID(),
    "mb-fk-probe-result-" + crypto.randomUUID(),
    "mb-fk-probe-result-" + crypto.randomUUID(),
  ];
  const now = new Date().toISOString();
  const kickoffDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now));
  const diagnosticSource = "API-Football-Global-History-DIAGNOSTIC";

  const matchStatement = (id: string, suffix: string): D1Statement =>
    db.prepare(
      "INSERT INTO matches (id,owner_id,scan_run_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status,created_at,updated_at,league,kickoff_date) VALUES (?,?,NULL,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).bind(
      id,
      ownerId,
      id,
      diagnosticSource,
      "D1 FK diagnostic",
      "D1 diagnostic",
      "men",
      "D1 diagnostic home " + suffix,
      "D1 diagnostic away " + suffix,
      now,
      "finished",
      now,
      now,
      "D1 FK diagnostic",
      kickoffDate,
    );

  const resultStatement = (
    id: string,
    matchId: string,
    homeScore: number,
    awayScore: number,
  ): D1Statement => {
    const outcome = homeScore > awayScore ? "1" : homeScore < awayScore ? "2" : "X";
    return db.prepare(
      "INSERT INTO match_results (id,owner_id,match_id,home_score,away_score,outcome_1x2,verified,source,finished_at,verified_at,created_at,home_goals,away_goals) VALUES (?,?,?,?,?,?,1,?,?,?,?,?,?) ON CONFLICT(owner_id,match_id) DO UPDATE SET home_score=excluded.home_score,away_score=excluded.away_score,outcome_1x2=excluded.outcome_1x2,verified=1,source=excluded.source,finished_at=excluded.finished_at,verified_at=excluded.verified_at,home_goals=excluded.home_goals,away_goals=excluded.away_goals",
    ).bind(
      id,
      ownerId,
      matchId,
      homeScore,
      awayScore,
      outcome,
      diagnosticSource,
      now,
      now,
      now,
      homeScore,
      awayScore,
    );
  };

  const matchBatch: ProbeStep = { ok: false, error: null };
  const parentVerification: ProbeStep = { ok: false, error: null };
  const resultBatch: ProbeStep = { ok: false, error: null };
  const resultUpsertVerification: ProbeStep = { ok: false, error: null };
  let stage = "INSERT_HISTORY_MATCHES";
  let cleanupError: string | null = null;

  try {
    // Match the production importer: commit the matches batch independently.
    const matchResults: D1Result[] = await db.batch([
      matchStatement(matchIds[0]!, "A"),
      matchStatement(matchIds[1]!, "B"),
    ]);
    if (matchResults.length !== 2 || matchResults.some(row => row.success !== true)) {
      throw new Error("D1_HISTORY_MATCH_BATCH_INCOMPLETE");
    }
    matchBatch.ok = true;

    stage = "VERIFY_HISTORY_MATCH_PARENTS";
    const parents = await db.prepare(
      "SELECT id,owner_id FROM matches WHERE id IN (?,?)",
    ).bind(...matchIds).all<{ id: string; owner_id: string }>();
    const parentRows = new Map((parents.results ?? []).map(row => [row.id, row.owner_id]));
    if (matchIds.some(id => parentRows.get(id) !== ownerId)) {
      throw new Error("D1_HISTORY_PROBE_MATCH_PARENT_MISSING");
    }
    parentVerification.ok = true;

    // Commit results in a second independent batch, using the exact production
    // INSERT ... ON CONFLICT(owner_id,match_id) upsert statement.
    stage = "INSERT_HISTORY_RESULTS";
    const resultRows: D1Result[] = await db.batch([
      resultStatement(resultIds[0]!, matchIds[0]!, 1, 0),
      resultStatement(resultIds[1]!, matchIds[1]!, 0, 1),
      // Repeat match A to exercise the production idempotent upsert branch.
      resultStatement(resultIds[2]!, matchIds[0]!, 2, 0),
    ]);
    if (resultRows.length !== 3 || resultRows.some(row => row.success !== true)) {
      throw new Error("D1_HISTORY_RESULT_BATCH_INCOMPLETE");
    }
    resultBatch.ok = true;

    stage = "VERIFY_HISTORY_RESULT_UPSERT";
    const persistedResults = await db.prepare(
      "SELECT id,owner_id,match_id,home_score,away_score FROM match_results WHERE owner_id=? AND match_id IN (?,?)",
    ).bind(ownerId, ...matchIds).all<{
      id: string; owner_id: string; match_id: string; home_score: number; away_score: number;
    }>();
    const resultByMatch = new Map((persistedResults.results ?? []).map(row => [row.match_id, row]));
    const first = resultByMatch.get(matchIds[0]!);
    const second = resultByMatch.get(matchIds[1]!);
    if (
      resultByMatch.size !== 2 ||
      first?.home_score !== 2 ||
      first?.away_score !== 0 ||
      second?.home_score !== 0 ||
      second?.away_score !== 1
    ) {
      throw new Error("D1_HISTORY_RESULT_UPSERT_VERIFICATION_FAILED");
    }
    resultUpsertVerification.ok = true;
  } catch (error) {
    const message = errorMessage(error);
    if (!matchBatch.ok) matchBatch.error = message;
    else if (!parentVerification.ok) parentVerification.error = message;
    else if (!resultBatch.ok) resultBatch.error = message;
    else resultUpsertVerification.error = message;
  } finally {
    // Always remove diagnostic children before parents. IDs are random and
    // scoped to this request; no existing user records can be selected.
    try {
      const cleanup: D1Result[] = await db.batch([
        db.prepare(
          "DELETE FROM match_results WHERE owner_id=? AND match_id IN (?,?)",
        ).bind(ownerId, ...matchIds),
        db.prepare(
          "DELETE FROM matches WHERE owner_id=? AND id IN (?,?)",
        ).bind(ownerId, ...matchIds),
      ]);
      if (cleanup.length !== 2 || cleanup.some(row => row.success !== true)) {
        throw new Error("D1_HISTORY_PROBE_CLEANUP_BATCH_INCOMPLETE");
      }
    } catch (error) {
      cleanupError = errorMessage(error);
    }
  }

  const [remainingMatches, remainingResults] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS count FROM matches WHERE id IN (?,?)")
      .bind(...matchIds).first<{ count: number }>(),
    db.prepare("SELECT COUNT(*) AS count FROM match_results WHERE id IN (?,?,?) OR match_id IN (?,?)")
      .bind(...resultIds, ...matchIds).first<{ count: number }>(),
  ]);
  const remainingMatchCount = Number(remainingMatches?.count ?? 0);
  const remainingResultCount = Number(remainingResults?.count ?? 0);

  const firstFailure = [
    ["INSERT_HISTORY_MATCHES", matchBatch],
    ["VERIFY_HISTORY_MATCH_PARENTS", parentVerification],
    ["INSERT_HISTORY_RESULTS", resultBatch],
    ["VERIFY_HISTORY_RESULT_UPSERT", resultUpsertVerification],
  ].find(([, step]) => !(step as ProbeStep).ok);

  return {
    requested: true,
    production_write_sequence: true,
    provider_requests_made: false,
    description: "Uses the same two separate D1 batches as the production importer: matches first, results second, then validates the production ON CONFLICT upsert path. Synthetic rows are deleted immediately.",
    matches_batch: matchBatch,
    parent_verification: parentVerification,
    match_results_batch: resultBatch,
    result_upsert_verification: resultUpsertVerification,
    failure_stage: firstFailure ? firstFailure[0] : null,
    cleanup_ok: cleanupError === null && remainingMatchCount === 0 && remainingResultCount === 0,
    cleanup_error: cleanupError,
    remaining_probe_matches: remainingMatchCount,
    remaining_probe_results: remainingResultCount,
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
