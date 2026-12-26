import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import type { HistoricalMatchRow } from "../../../../utils/d1-prediction-engine";
import {
  buildGlobalOwnerG3Report,
  readGlobalOwnerHistoryRows,
  readGlobalOwnerArchiveHistoryForBenchmark,
  buildGlobalOwnerMarketQuoteQueries,
  readGlobalOwnerMarketQuoteRows,
  buildGlobalOwnerMarketProbabilities,
  isEligibleGlobalOwnerHistoryRow,
  deduplicateGlobalOwnerG3Targets,
  GLOBAL_OWNER_G3_SOURCE_ROWS_HARD_LIMIT,
  buildGlobalOwnerOddsArchiveMatchQueries,
  readGlobalOwnerOddsArchiveMatches,
  resolveGlobalOwnerOddsArchiveLinks,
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
    const historyPage = await readGlobalOwnerHistoryRows(db, user.id, HISTORY_START_AT, now);
    const rows = historyPage.rows;
    const sourceRowsTruncated = historyPage.source_rows_truncated;
    // Only qualifying senior men's GLOBAL owner fixtures are benchmark targets.
    // Keep the full owner rows as possible past history, but do not spend D1
    // archive queries on ineligible records. A capped sample is already blocked
    // by policy, so no additional archive/odds reads can change its gate result.
    const g3TargetRows = deduplicateGlobalOwnerG3Targets(rows.filter(isEligibleGlobalOwnerHistoryRow));
    let archiveHistoryRows: HistoricalMatchRow[] = [];
    let archiveHistoryReadStatus = sourceRowsTruncated ? "SKIPPED_SOURCE_ROWS_TRUNCATED" : "COMPLETE";
    let archiveHistoryReadError: string | null = null;
    if (!sourceRowsTruncated) {
      try {
        archiveHistoryRows = await readGlobalOwnerArchiveHistoryForBenchmark(db, g3TargetRows);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const failedCode = detail.startsWith("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:")
          ? detail.slice("EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:".length).split(":")[0] || "D1_QUERY_FAILED"
          : "";
        if (failedCode !== "D1_RESOURCE_LIMIT") throw error;
        // The authenticated owner's verified results remain complete and safe
        // as a model-history source. If shared archive reads exhaust D1's short
        // resource window, return an owner-only diagnostic instead of failing
        // the entire G3 report. The normal forecast/sample gates still apply;
        // this fallback can never convert a blocked G3 into PASS by itself.
        archiveHistoryReadStatus = "OWNER_HISTORY_ONLY_D1_RESOURCE_LIMIT";
        archiveHistoryReadError = "D1_RESOURCE_LIMIT";
      }
    }
    // The odds archive has its own matches table and provider_odds.match_id FK.
    // Legacy MoviOdds prices keep a provider-specific fixture ID, not the
    // API-Football history ID. Link the same real match by strict owner,
    // country, competition, ordered teams and kickoff before reading its odds.
    const oddsMatchCandidateTargets = !sourceRowsTruncated
      ? g3TargetRows.map(row => ({
          id: String(row.id ?? ""),
          kickoff_at: String(row.kickoff_at ?? ""),
          country: String(row.country ?? ""),
          competition: String(row.competition ?? ""),
          home_team: String(row.home_team ?? ""),
          away_team: String(row.away_team ?? ""),
        }))
      : [];
    // Read the complete owner archive first. Candidate discovery is team-first,
    // not limited to matches that happen to share the same date/time window.
    const oddsArchiveQueries = oddsDb && !sourceRowsTruncated
      ? buildGlobalOwnerOddsArchiveMatchQueries(user.id)
      : [];
    const oddsArchiveRead = oddsDb
      ? await readGlobalOwnerOddsArchiveMatches(oddsDb, oddsArchiveQueries)
      : { rows: [], truncated: false };
    const oddsMatchLinks = resolveGlobalOwnerOddsArchiveLinks(
      oddsMatchCandidateTargets,
      oddsArchiveRead.rows,
      oddsArchiveRead.truncated,
    );
    const ownerHasAnySavedQuotes = oddsDb
      ? await oddsDb.prepare(
          "SELECT 1 AS found FROM provider_odds INDEXED BY provider_odds_owner_match_capture_idx WHERE owner_id=? LIMIT 1",
        ).bind(user.id).first<{ found: number }>()
      : null;
    const marketQuoteQueries = !sourceRowsTruncated && oddsDb && g3TargetRows.length
      ? buildGlobalOwnerMarketQuoteQueries(user.id, g3TargetRows.map(row => ({
          id: String(row.id ?? ""),
          external_id: row.external_id ?? null,
          source: row.source ?? null,
          kickoff_at: row.kickoff_at ?? null,
          odds_match_ids: oddsMatchLinks.oddsMatchIdsByTarget.get(String(row.id ?? "")) ?? [],
        })))
      : [];
    const marketQuoteRows: GlobalOwnerMarketQuoteRow[] = oddsDb
      ? await readGlobalOwnerMarketQuoteRows(oddsDb, marketQuoteQueries)
      : [];
    const marketEvidence = buildGlobalOwnerMarketProbabilities(marketQuoteRows);
    const marketQuoteRowsLinkedByOddsMatchMetadata = marketQuoteRows.filter(row => Number(row.matched_via_odds_match_metadata ?? 0) === 1).length;
    const marketQuoteRowsLinkedByProviderFixtureId = marketQuoteRows.filter(row => Number(row.matched_via_provider_fixture_id ?? 0) === 1).length;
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
      source_rows_limit: GLOBAL_OWNER_G3_SOURCE_ROWS_HARD_LIMIT,
      source_rows_truncated: sourceRowsTruncated,
      shared_archive_history_read_status: archiveHistoryReadStatus,
      shared_archive_history_read_error: archiveHistoryReadError,
      shared_archive_history_rows_loaded: report.shared_archive_history_rows_read,
      shared_archive_history_duplicates_ignored: report.shared_archive_history_duplicates_ignored,
      owner_market_quote_rows_read: marketQuoteRows.length,
      owner_market_quote_rows_linked_by_odds_match_metadata: marketQuoteRowsLinkedByOddsMatchMetadata,
      owner_market_quote_rows_linked_by_provider_fixture_id: marketQuoteRowsLinkedByProviderFixtureId,
      owner_market_odds_archive_match_rows_read: oddsMatchLinks.archive_match_rows_read,
      owner_market_odds_match_team_pair_candidates: oddsMatchLinks.team_pair_candidates,
      owner_market_odds_match_scope_match_candidates: oddsMatchLinks.scope_match_candidates,
      owner_market_odds_match_scope_mismatch_candidates: oddsMatchLinks.scope_mismatch_candidates,
      owner_market_odds_match_rejected_country_candidates: oddsMatchLinks.country_mismatch_candidates,
      owner_market_odds_match_rejected_competition_candidates: oddsMatchLinks.competition_mismatch_candidates,
      owner_market_odds_match_scope_mismatch_samples: oddsMatchLinks.scope_mismatch_samples,
      owner_market_odds_match_team_name_mismatch_samples: oddsMatchLinks.team_name_mismatch_samples,
      owner_market_odds_match_rejected_kickoff_candidates: oddsMatchLinks.kickoff_mismatch_candidates,
      owner_market_odds_match_kickoff_mismatch_samples: oddsMatchLinks.kickoff_mismatch_samples,
      owner_market_odds_match_targets_linked: oddsMatchLinks.target_matches_linked,
      owner_market_odds_match_targets_ambiguous: oddsMatchLinks.ambiguous_targets,
      owner_market_odds_match_candidates_truncated: oddsMatchLinks.archive_matches_truncated,
      owner_has_any_saved_market_quotes: Boolean(ownerHasAnySavedQuotes),
      owner_market_complete_bookmaker_triplets: marketEvidence.complete_bookmaker_triplets,
      owner_market_rejected_quote_rows: marketEvidence.rejected_quote_rows,
      owner_market_valid_quote_rows: marketEvidence.valid_quote_rows,
      owner_market_valid_quote_rows_by_provider: marketEvidence.valid_quote_rows_by_provider,
      owner_market_complete_triplets_by_provider: marketEvidence.complete_triplets_by_provider,
      owner_market_complete_triplets_by_bookmaker: marketEvidence.complete_triplets_by_bookmaker,
      owner_market_incomplete_groups_missing_1: marketEvidence.incomplete_groups_missing_1,
      owner_market_incomplete_groups_missing_x: marketEvidence.incomplete_groups_missing_x,
      owner_market_incomplete_groups_missing_2: marketEvidence.incomplete_groups_missing_2,
      owner_market_triplets_rejected_timestamp_spread: marketEvidence.triplets_rejected_timestamp_spread,
      owner_market_triplets_accepted_as_verified_closing: marketEvidence.triplets_accepted_as_verified_closing,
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
