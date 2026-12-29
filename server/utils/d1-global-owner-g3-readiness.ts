import type { D1DatabaseBinding } from "./d1-auth";
import { createReadinessStageError } from "./d1-readiness-diagnostic";
import type { HistoricalMatchRow } from "./d1-prediction-engine";
import {
  buildGlobalOwnerG3Report,
  readGlobalOwnerHistoryRows,
  readGlobalOwnerArchiveHistoryForBenchmark,
  buildGlobalOwnerMarketQuoteQueries,
  readGlobalOwnerMarketQuoteRows,
  buildGlobalOwnerMarketProbabilities,
  isEligibleGlobalOwnerHistoryRow,
  deduplicateGlobalOwnerG3Targets,
  buildGlobalOwnerOddsArchiveMatchQueries,
  readGlobalOwnerOddsArchiveMatches,
  resolveGlobalOwnerOddsArchiveLinks,
  type GlobalOwnerHistoryInput,
  type GlobalOwnerMarketQuoteRow,
  type GlobalOwnerG3Report,
} from "./d1-global-owner-history-benchmark";

export const GLOBAL_G3_HISTORY_START_AT = "2024-01-01T00:00:00.000Z";

export interface D1GlobalOwnerG3ValidationSnapshot {
  report: GlobalOwnerG3Report;
  generated_at: string;
  source_rows_fetched: number;
  source_rows_truncated: boolean;
  shared_archive_history_rows_loaded: number;
  shared_archive_history_duplicates_ignored: number;
  shared_archive_history_read_status?: string;
  shared_archive_history_read_error?: string | null;
  owner_market_quote_rows_read: number;
  owner_market_quote_rows_linked_by_odds_match_metadata: number;
  owner_market_quote_rows_linked_by_provider_fixture_id: number;
  owner_market_odds_match_team_pair_candidates: number;
  owner_market_odds_match_scope_match_candidates: number;
  owner_market_odds_match_scope_mismatch_candidates: number;
  owner_market_odds_match_rejected_country_candidates: number;
  owner_market_odds_match_rejected_competition_candidates: number;
  owner_market_odds_match_scope_mismatch_samples: unknown[];
  owner_market_odds_match_team_name_mismatch_samples: unknown[];
  owner_market_odds_match_rejected_kickoff_candidates: number;
  owner_market_odds_match_kickoff_mismatch_samples: unknown[];
  owner_market_odds_match_targets_linked: number;
  owner_market_odds_match_targets_ambiguous: number;
  owner_market_odds_match_candidates_truncated: boolean;
  owner_has_any_saved_market_quotes: boolean;
  owner_market_rejected_quote_rows: number;
  owner_market_valid_quote_rows: number;
  owner_market_valid_quote_rows_by_provider: Record<string, number>;
  owner_market_complete_triplets_by_provider: Record<string, number>;
  owner_market_complete_triplets_by_bookmaker: Record<string, number>;
  owner_market_incomplete_groups_missing_1: number;
  owner_market_incomplete_groups_missing_x: number;
  owner_market_incomplete_groups_missing_2: number;
  owner_market_triplets_rejected_timestamp_spread: number;
  owner_market_triplets_accepted_as_verified_closing: number;
  market_quote_database_available: boolean;
  owner_market_complete_bookmaker_triplets: number;
}

/**
 * Run the exact owner-scoped G3 production benchmark used by the diagnostic
 * endpoint. This helper is shared by the read-only UI report and the server-side
 * coupon writer gate, so coupon creation cannot rely on stale client G3 state.
 */
export async function buildD1GlobalOwnerG3ValidationSnapshot(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding | undefined,
  ownerId: string,
  now = new Date(),
): Promise<D1GlobalOwnerG3ValidationSnapshot> {
  const generatedAt = now.toISOString();
  let historyPage: Awaited<ReturnType<typeof readGlobalOwnerHistoryRows>>;
  try {
    historyPage = await readGlobalOwnerHistoryRows(db, ownerId, GLOBAL_G3_HISTORY_START_AT, generatedAt);
  } catch (error) {
    throw createReadinessStageError("GLOBAL_G3_READINESS_STAGE", "OWNER_HISTORY", error);
  }
  const rows: GlobalOwnerHistoryInput[] = historyPage.rows;
  const sourceRowsTruncated = historyPage.source_rows_truncated;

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
      if (failedCode !== "D1_RESOURCE_LIMIT") {
        throw createReadinessStageError("GLOBAL_G3_READINESS_STAGE", "SHARED_ARCHIVE_HISTORY", error);
      }
      // Owner-verified rows remain a valid model-history source. This fallback
      // does not add shared archive rows or relax any G3 sample/market gate.
      archiveHistoryReadStatus = "OWNER_HISTORY_ONLY_D1_RESOURCE_LIMIT";
      archiveHistoryReadError = "D1_RESOURCE_LIMIT";
    }
  }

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

  const oddsArchiveQueries = oddsDb && !sourceRowsTruncated && g3TargetRows.length
    ? buildGlobalOwnerOddsArchiveMatchQueries(ownerId, g3TargetRows.map(row => ({
        kickoff_at: String(row.kickoff_at ?? ""),
      })))
    : [];
  let oddsArchiveRead: Awaited<ReturnType<typeof readGlobalOwnerOddsArchiveMatches>>;
  try {
    oddsArchiveRead = oddsDb
      ? await readGlobalOwnerOddsArchiveMatches(oddsDb, oddsArchiveQueries)
      : { rows: [], truncated: false };
  } catch (error) {
    throw createReadinessStageError("GLOBAL_G3_READINESS_STAGE", "ODDS_ARCHIVE_MATCHES", error);
  }
  const oddsMatchLinks = resolveGlobalOwnerOddsArchiveLinks(
    oddsMatchCandidateTargets,
    oddsArchiveRead.rows,
    oddsArchiveRead.truncated,
  );

  let ownerHasAnySavedQuotes: { found: number } | null = null;
  try {
    ownerHasAnySavedQuotes = oddsDb
      ? await oddsDb.prepare(
          "SELECT 1 AS found FROM provider_odds INDEXED BY provider_odds_owner_match_capture_idx WHERE owner_id=? LIMIT 1",
        ).bind(ownerId).first<{ found: number }>()
      : null;
  } catch (error) {
    throw createReadinessStageError("GLOBAL_G3_READINESS_STAGE", "OWNER_QUOTE_PRESENCE", error);
  }
  const marketQuoteQueries = !sourceRowsTruncated && oddsDb && g3TargetRows.length
    ? buildGlobalOwnerMarketQuoteQueries(ownerId, g3TargetRows.map(row => ({
        id: String(row.id ?? ""),
        external_id: row.external_id ?? null,
        source: row.source ?? null,
        kickoff_at: row.kickoff_at ?? null,
        odds_match_ids: oddsMatchLinks.oddsMatchIdsByTarget.get(String(row.id ?? "")) ?? [],
      })))
    : [];
  let marketQuoteRows: GlobalOwnerMarketQuoteRow[] = [];
  try {
    marketQuoteRows = oddsDb
      ? await readGlobalOwnerMarketQuoteRows(oddsDb, marketQuoteQueries)
      : [];
  } catch (error) {
    throw createReadinessStageError("GLOBAL_G3_READINESS_STAGE", "OWNER_MARKET_QUOTES", error);
  }
  const marketEvidence = buildGlobalOwnerMarketProbabilities(marketQuoteRows);

  const report = buildGlobalOwnerG3Report(rows, {
    sourceRowsTruncated,
    archiveHistoryRows,
    marketProbabilitiesByFixture: marketEvidence.probabilitiesByFixture,
    marketCompleteTriplets: marketEvidence.complete_bookmaker_triplets,
  });

  return {
    report,
    generated_at: generatedAt,
    source_rows_fetched: rows.length,
    source_rows_truncated: sourceRowsTruncated,
    shared_archive_history_rows_loaded: report.shared_archive_history_rows_read,
    shared_archive_history_duplicates_ignored: report.shared_archive_history_duplicates_ignored,
    shared_archive_history_read_status: archiveHistoryReadStatus,
    shared_archive_history_read_error: archiveHistoryReadError,
    owner_market_quote_rows_read: marketQuoteRows.length,
    owner_market_quote_rows_linked_by_odds_match_metadata: marketQuoteRows.filter(row => Number(row.matched_via_odds_match_metadata ?? 0) === 1).length,
    owner_market_quote_rows_linked_by_provider_fixture_id: marketQuoteRows.filter(row => Number(row.matched_via_provider_fixture_id ?? 0) === 1).length,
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
    owner_market_complete_bookmaker_triplets: marketEvidence.complete_bookmaker_triplets,
  };
}
