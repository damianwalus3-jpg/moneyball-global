import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import type { HistoricalMatchRow } from "../../../../utils/d1-prediction-engine";
import {
  buildGlobalOwnerG3Report,
  buildGlobalOwnerHistoryQuery,
  readGlobalOwnerArchiveHistoryForBenchmark,
  buildGlobalOwnerMarketQuoteQueries,
  readGlobalOwnerMarketQuoteRows,
  buildGlobalOwnerMarketProbabilities,
  isEligibleGlobalOwnerHistoryRow,
  deduplicateGlobalOwnerG3Targets,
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
    // Only qualifying senior men's GLOBAL owner fixtures are benchmark targets.
    // Keep the full owner rows as possible past history, but do not spend D1
    // archive queries on ineligible records. A capped sample is already blocked
    // by policy, so no additional archive/odds reads can change its gate result.
    const g3TargetRows = deduplicateGlobalOwnerG3Targets(rows.filter(isEligibleGlobalOwnerHistoryRow));
    const archiveHistoryRows: HistoricalMatchRow[] = sourceRowsTruncated
      ? []
      : await readGlobalOwnerArchiveHistoryForBenchmark(db, g3TargetRows);
    // Historical prematch market benchmark is read only from quote snapshots
    // actually persisted for this owner in the separate ODDS D1 database.
    // API-Football's remote odds endpoint retains only a short rolling history,
    // so the diagnostic never pretends that missing historical prices exist.
    const marketQuoteQueries = !sourceRowsTruncated && oddsDb && g3TargetRows.length
      ? buildGlobalOwnerMarketQuoteQueries(user.id, g3TargetRows.map(row => ({
          id: String(row.id ?? ""),
          external_id: row.external_id ?? null,
          source: row.source ?? null,
          kickoff_at: row.kickoff_at ?? null,
        })))
      : [];
    const marketQuoteRows: GlobalOwnerMarketQuoteRow[] = oddsDb
      ? await readGlobalOwnerMarketQuoteRows(oddsDb, marketQuoteQueries)
      : [];
    const marketEvidence = buildGlobalOwnerMarketProbabilities(marketQuoteRows);
    const marketQuoteRowsLinkedByCanonicalFixtureId = marketQuoteRows.filter(row => Number(row.matched_via_canonical_fixture_id ?? 0) === 1).length;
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
      owner_market_quote_rows_linked_by_canonical_fixture_id: marketQuoteRowsLinkedByCanonicalFixtureId,
      owner_market_complete_bookmaker_triplets: marketEvidence.complete_bookmaker_triplets,
      owner_market_rejected_quote_rows: marketEvidence.rejected_quote_rows,
      market_quote_database_available: Boolean(oddsDb),
      report,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const archiveReadFailed = detail.startsWith("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:");
    const archiveFailureCode = archiveReadFailed
      ? detail.slice("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:".length).split(":")[0] || "D1_QUERY_FAILED"
      : "";
    const safeMessage = archiveReadFailed
      ? archiveFailureCode === "D1_RESOURCE_LIMIT"
        ? "Odczyt archiwum G3 został wstrzymany przez chwilowy limit zasobów D1. Nie zmieniono prognoz, kuponów ani salda. Ponów raport po krótkiej przerwie."
        : "Nie udało się odczytać archiwum G3 (" + archiveFailureCode + "). Raport nie jest kompletny i nie zmienia danych finansowych."
      : detail.slice(0, 300);
    return jsonResponse({
      ok: false,
      error: "GLOBAL_MODEL_VALIDATION_FAILED",
      message: safeMessage,
      ...(archiveReadFailed ? {
        diagnostic_stage: "archive_history",
        diagnostic_code: archiveFailureCode,
      } : {}),
    }, 503);
  }
});
