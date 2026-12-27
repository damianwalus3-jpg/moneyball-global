import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import { GLOBAL_G3_HISTORY_START_AT, buildD1GlobalOwnerG3ValidationSnapshot } from "../../../../utils/d1-global-owner-g3-readiness";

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

    const snapshot = await buildD1GlobalOwnerG3ValidationSnapshot(db, oddsDb, user.id);
    const report = snapshot.report;

    // Never return owner IDs, fixture IDs, team names, or raw match history.
    return jsonResponse({
      ok: true,
      diagnostic_only: true,
      no_provider_requests_made: true,
      source: "authenticated-owner API-Football-Global-History + dual-source-confirmed GLOBAL fixtures",
      source_policy: "owner-scoped; imported API-Football global history or API-Football/FootyNomad fixture results with verified=1 and two distinct provider names in the result source",
      history_start: GLOBAL_G3_HISTORY_START_AT,
      generated_at: snapshot.generated_at,
      source_rows_fetched: snapshot.source_rows_fetched,
      source_rows_limit: 2500,
      source_rows_truncated: snapshot.source_rows_truncated,
      shared_archive_history_rows_loaded: snapshot.shared_archive_history_rows_loaded,
      shared_archive_history_duplicates_ignored: snapshot.shared_archive_history_duplicates_ignored,
      shared_archive_history_read_status: snapshot.shared_archive_history_read_status ?? "COMPLETE",
      shared_archive_history_read_error: snapshot.shared_archive_history_read_error ?? null,
      owner_market_quote_rows_read: snapshot.owner_market_quote_rows_read,
      owner_market_quote_rows_linked_by_odds_match_metadata: snapshot.owner_market_quote_rows_linked_by_odds_match_metadata,
      owner_market_quote_rows_linked_by_provider_fixture_id: snapshot.owner_market_quote_rows_linked_by_provider_fixture_id,
      owner_market_odds_match_team_pair_candidates: snapshot.owner_market_odds_match_team_pair_candidates,
      owner_market_odds_match_scope_match_candidates: snapshot.owner_market_odds_match_scope_match_candidates,
      owner_market_odds_match_scope_mismatch_candidates: snapshot.owner_market_odds_match_scope_mismatch_candidates,
      owner_market_odds_match_rejected_country_candidates: snapshot.owner_market_odds_match_rejected_country_candidates,
      owner_market_odds_match_rejected_competition_candidates: snapshot.owner_market_odds_match_rejected_competition_candidates,
      owner_market_odds_match_scope_mismatch_samples: snapshot.owner_market_odds_match_scope_mismatch_samples,
      owner_market_odds_match_team_name_mismatch_samples: snapshot.owner_market_odds_match_team_name_mismatch_samples,
      owner_market_odds_match_rejected_kickoff_candidates: snapshot.owner_market_odds_match_rejected_kickoff_candidates,
      owner_market_odds_match_kickoff_mismatch_samples: snapshot.owner_market_odds_match_kickoff_mismatch_samples,
      owner_market_odds_match_targets_linked: snapshot.owner_market_odds_match_targets_linked,
      owner_market_odds_match_targets_ambiguous: snapshot.owner_market_odds_match_targets_ambiguous,
      owner_market_odds_match_candidates_truncated: snapshot.owner_market_odds_match_candidates_truncated,
      owner_has_any_saved_market_quotes: snapshot.owner_has_any_saved_market_quotes,
      owner_market_complete_bookmaker_triplets: snapshot.owner_market_complete_bookmaker_triplets,
      owner_market_rejected_quote_rows: snapshot.owner_market_rejected_quote_rows,
      owner_market_valid_quote_rows: snapshot.owner_market_valid_quote_rows,
      owner_market_valid_quote_rows_by_provider: snapshot.owner_market_valid_quote_rows_by_provider,
      owner_market_complete_triplets_by_provider: snapshot.owner_market_complete_triplets_by_provider,
      owner_market_complete_triplets_by_bookmaker: snapshot.owner_market_complete_triplets_by_bookmaker,
      owner_market_incomplete_groups_missing_1: snapshot.owner_market_incomplete_groups_missing_1,
      owner_market_incomplete_groups_missing_x: snapshot.owner_market_incomplete_groups_missing_x,
      owner_market_incomplete_groups_missing_2: snapshot.owner_market_incomplete_groups_missing_2,
      owner_market_triplets_rejected_timestamp_spread: snapshot.owner_market_triplets_rejected_timestamp_spread,
      owner_market_triplets_accepted_as_verified_closing: snapshot.owner_market_triplets_accepted_as_verified_closing,
      market_quote_database_available: snapshot.market_quote_database_available,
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
