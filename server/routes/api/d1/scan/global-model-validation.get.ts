import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import { readD1EuropeanArchiveHistory } from "../../../../utils/d1-european-archive-history";
import type { EuropeanArchiveHistoryTarget } from "../../../../utils/d1-european-archive-history";
import type { HistoricalMatchRow } from "../../../../utils/d1-prediction-engine";
import {
  buildGlobalOwnerG3Report,
  buildGlobalOwnerHistoryQuery,
  GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
  type GlobalOwnerHistoryInput,
} from "../../../../utils/d1-global-owner-history-benchmark";

const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const now = new Date().toISOString();
    const query = buildGlobalOwnerHistoryQuery(
      user.id,
      HISTORY_START_AT,
      now,
      GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
    );
    const result = await db.prepare(query.sql)
      .bind(...query.bindings)
      .all<GlobalOwnerHistoryInput>();
    const rows = result.results ?? [];
    const sourceRowsTruncated = rows.length >= GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT;
    // The deployed GLOBAL model merges owner-verified results with the shared
    // GLOBAL archive, then filters each target to its exact competition and
    // strict past-only cutoff. Keep this archive read bounded and sequential.
    const archiveHistoryRows: HistoricalMatchRow[] = [];
    const archiveTargets: EuropeanArchiveHistoryTarget[] = rows.map((row) => ({
      country: row.country ?? null,
      competition: row.competition ?? null,
      home_team: String(row.home_team ?? ""),
      away_team: String(row.away_team ?? ""),
      kickoff_at: row.kickoff_at ?? null,
    }));
    for (let offset = 0; offset < archiveTargets.length; offset += 50) {
      const batch = archiveTargets.slice(offset, offset + 50);
      const archive = await readD1EuropeanArchiveHistory(
        db,
        batch,
        "GLOBAL_ARCHIVE",
        17,
      );
      archiveHistoryRows.push(...archive.rows);
    }
    const report = buildGlobalOwnerG3Report(rows, {
      sourceRowsTruncated,
      archiveHistoryRows,
    });

    // Never return owner IDs, fixture IDs, team names, or raw match history.
    return jsonResponse({
      ok: true,
      diagnostic_only: true,
      no_provider_requests_made: true,
      source: "authenticated-owner API-Football-Global-History",
      history_start: HISTORY_START_AT,
      generated_at: now,
      source_rows_fetched: rows.length,
      source_rows_limit: GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
      source_rows_truncated: sourceRowsTruncated,
      shared_archive_history_rows_loaded: report.shared_archive_history_rows_read,
      shared_archive_history_duplicates_ignored: report.shared_archive_history_duplicates_ignored,
      report,
    });
  } catch (error) {
    return jsonResponse({
      ok: false,
      error: "GLOBAL_MODEL_VALIDATION_FAILED",
      message: error instanceof Error ? error.message.slice(0, 300) : "UNKNOWN_G3_ERROR",
    }, 503);
  }
});
