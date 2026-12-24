import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import { readD1EuropeanArchiveHistory } from "../../../../utils/d1-european-archive-history";
import type { EuropeanArchiveHistoryTarget } from "../../../../utils/d1-european-archive-history";
import type { HistoricalMatchRow } from "../../../../utils/d1-prediction-engine";
import {
  buildGlobalOwnerG3Report,
  buildGlobalOwnerHistoryQuery,
  buildGlobalOwnerMarketQuoteQueries,
  buildGlobalOwnerMarketProbabilities,
  GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
  type GlobalOwnerHistoryInput,
  type GlobalOwnerMarketQuoteRow,
} from "../../../../utils/d1-global-owner-history-benchmark";

const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const environment = getD1Environment(request);
  const db = environment?.DB;
  const oddsDb = environment?.ODDS;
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
    // Historical prematch market benchmark is read only from quote snapshots
    // actually persisted for this owner in the separate ODDS D1 database.
    // API-Football's remote odds endpoint retains only a short rolling history,
    // so the diagnostic never pretends that missing historical prices exist.
    const marketQuoteRows: GlobalOwnerMarketQuoteRow[] = [];
    if (oddsDb && rows.length) {
      const marketQueries = buildGlobalOwnerMarketQuoteQueries(
        user.id,
        rows.map(row => String(row.id ?? "")),
      );
      for (const marketQuery of marketQueries) {
        const marketResult = await oddsDb.prepare(marketQuery.sql)
          .bind(...marketQuery.bindings)
          .all<GlobalOwnerMarketQuoteRow>();
        marketQuoteRows.push(...(marketResult.results ?? []));
      }
    }
    const marketEvidence = buildGlobalOwnerMarketProbabilities(marketQuoteRows);
    const report = buildGlobalOwnerG3Report(rows, {
      sourceRowsTruncated,
      archiveHistoryRows,
      marketProbabilitiesByFixture: marketEvidence.probabilitiesByFixture,
      marketCompleteTriplets: marketEvidence.complete_bookmaker_triplets,
    });

    // Never return owner IDs, fixture IDs, team names, or raw match history.
    return jsonResponse({
      ok: true,
      diagnostic_only: true,
      no_provider_requests_made: true,
      source: "authenticated-owner API-Football-Global-History + dual-source-confirmed GLOBAL fixtures",
      source_policy: "owner-scoped; imported API-Football global history or API-Football/FootyNomad fixture results with verified=1 and two distinct provider names in the result source",
      history_start: HISTORY_START_AT,
      generated_at: now,
      source_rows_fetched: rows.length,
      source_rows_limit: GLOBAL_OWNER_G3_SOURCE_ROWS_LIMIT,
      source_rows_truncated: sourceRowsTruncated,
      shared_archive_history_rows_loaded: report.shared_archive_history_rows_read,
      shared_archive_history_duplicates_ignored: report.shared_archive_history_duplicates_ignored,
      owner_market_quote_rows_read: marketQuoteRows.length,
      owner_market_complete_bookmaker_triplets: marketEvidence.complete_bookmaker_triplets,
      owner_market_rejected_quote_rows: marketEvidence.rejected_quote_rows,
      market_quote_database_available: Boolean(oddsDb),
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
