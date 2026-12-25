import { defineHandler } from "nitro";
import { apiFootballTransportMode, isApiFootballConfigured } from "../../../utils/api-football-transport";
import { isOddsPapiKeyConfigured } from "../../../utils/d1-oddspapi";
import { D1_PAUSED_RESULT_PROVIDERS, D1_RESULT_PROVIDERS } from "../../../utils/d1-result-provider-list";
import { buildD1CouponFinanceIntegrityQuery, buildD1GlobalCouponSettlementIntegrityQuery } from "../../../utils/d1-coupon-finance";
import { inspectD1ImportMarker } from "../../../utils/d1-import-readiness";
import {
  buildD1CouponReconciliationReadinessQuery,
  buildD1PendingCouponLegSelectionDiagnosticsQuery,
  buildD1PendingCouponLegMatchDiagnosticsQuery,
  buildD1PendingCouponHighlightlyDiagnosticsQuery,
} from "../../../utils/d1-automatic-results-sync";
import {
  getD1Environment,
  jsonResponse,
  randomToken,
  sha256,
  type D1DatabaseBinding,
} from "../../../utils/d1-auth";
import {
  D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET,
  summarizeD1HighlightlyPaginationCursor,
  summarizeD1HighlightlyRunHistory,
} from "../../../utils/d1-highlightly-results-sync";

interface DatabaseInspection {
  name: string;
  ready: boolean;
  error?: string;
  migrations_applied?: number;
  migrations_required?: number;
  missing_tables?: string[];
}

const REQUIRED_MIGRATIONS = [
  "0001_initial.sql",
  "0002_moneyball_tracker_scan_state.sql",
  "0003_d1_auth_rate_limits.sql",
  "0004_preserve_nullable_historical_odds.sql",
  "0005_durable_data_import_state.sql",
  "0006_preserve_project_work_log.sql",
  "0007_transactional_coupon_writes.sql",
  "0008_d1_automatic_results_sync.sql",
  "0009_highlightly_independent_results.sql",
  "0010_d1_device_pairing.sql",
  "0011_european_season_archive.sql",
  "0012_european_archive_error_details.sql",
  "0013_european_archive_source_isolation.sql",
  "0014_european_archive_country_lookup_index.sql",
  "0015_api_football_forecasts.sql",
  "0016_european_archive_fixture_xg.sql",
  "0017_d1_scan_resource_indexes.sql",
  "0018_global_worldwide_xg_catalog_requeue.sql",
  "0019_immutable_coupon_odds_snapshots.sql",
  "0020_coupon_odds_source_url_and_immutable_trigger.sql",
  "0021_match_results_owner_verified_match_idx.sql",
  "0022_drop_redundant_result_replay_index.sql",
  "0023_api_football_due_queue_index.sql",
  "0024_predictions_pending_match_coverage_idx.sql",
  "0025_predictions_settlement_match_coverage_idx.sql",
  "0026_matches_owner_source_external_id_idx.sql",
  "0027_provider_odds_owner_fixture_idx.sql",
] as const;

async function inspectDatabase(
  db: D1DatabaseBinding | undefined,
  name: string,
  requiredTables: readonly string[],
): Promise<DatabaseInspection> {
  if (!db) {
    return { name, ready: false, error: "binding_missing" };
  }

  try {
    const migrationResult = await db.prepare(
      "SELECT COUNT(*) AS count FROM d1_migrations WHERE name IN (" + REQUIRED_MIGRATIONS.map(() => "?").join(",") + ")",
    ).bind(...REQUIRED_MIGRATIONS).first<{ count: number }>();

    const tableResult = await db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (" +
        requiredTables.map(() => "?").join(",") +
        ")",
    ).bind(...requiredTables).all<{ name: string }>();

    const present = new Set((tableResult.results ?? []).map((row) => row.name));
    const missingTables = requiredTables.filter((table) => !present.has(table));
    const migrationCount = Number(migrationResult?.count ?? 0);

    return {
      name,
      ready: migrationCount === REQUIRED_MIGRATIONS.length && missingTables.length === 0,
      migrations_applied: migrationCount,
      migrations_required: REQUIRED_MIGRATIONS.length,
      missing_tables: missingTables,
    };
  } catch {
    return { name, ready: false, error: "database_check_failed" };
  }
}

/**
 * Read-only readiness check for all four free-plan D1 databases.
 * Coupon diagnostics expose aggregate type/selection counts only—never owner IDs,
 * coupon IDs, individual stakes or bank balances.
 */
export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  if (!env) {
    return jsonResponse({
      ok: false,
      backend: "cloudflare-d1-free-shards",
      error: "WORKER_ENV_UNAVAILABLE",
    }, 503);
  }

  const databaseNames = env.APP_ENV === "preview"
    ? {
      main: "moneyball-preview-main",
      predictionsA: "moneyball-preview-predictions-a",
      predictionsB: "moneyball-preview-predictions-b",
      odds: "moneyball-preview-odds",
    }
    : {
      main: "moneyball-global-db",
      predictionsA: "moneyball-predictions-a-db",
      predictionsB: "moneyball-predictions-b-db",
      odds: "moneyball-provider-odds-db",
    };

  const [main, predictionsA, predictionsB, odds] = await Promise.all([
    inspectDatabase(env.DB, databaseNames.main, [
      "app_users", "app_sessions", "matches", "predictions", "coupons",
      "coupon_legs", "match_results", "bankroll_transactions",
      "moneyball_import_state", "project_work_log", "moneyball_coupon_requests",
      "moneyball_result_sync_runs", "moneyball_highlightly_sync_runs", "moneyball_highlightly_observations",
      "moneyball_device_pairing_codes", "mb_european_archive_catalog",
      "mb_european_archive_seasons", "mb_european_archive_fixtures",
      "mb_european_archive_standings", "api_football_forecasts", "mb_european_archive_fixture_stats",
    ]),
    inspectDatabase(env.PREDICTIONS_A, databaseNames.predictionsA, [
      "app_users", "app_sessions", "scan_runs", "matches", "predictions",
      "moneyball_import_state",
    ]),
    inspectDatabase(env.PREDICTIONS_B, databaseNames.predictionsB, [
      "app_users", "app_sessions", "scan_runs", "matches", "predictions",
      "moneyball_import_state",
    ]),
    inspectDatabase(env.ODDS, databaseNames.odds, [
      "app_users", "matches", "provider_odds", "moneyball_import_state",
    ]),
  ]);

  const databases = { main, predictions_a: predictionsA, predictions_b: predictionsB, odds };

  // Public health exposes only aggregate G3 archive-import progress. Owner
  // identifiers and the serialized D1 import plan are never returned.
  let globalG3OddsHistoryImport: Record<string, unknown> = {
    status: "unavailable",
  };
  if (env.DB) {
    try {
      const activeOwners = await env.DB.prepare(
        "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
      ).all<{ id: string }>();
      const owners = activeOwners.results ?? [];
      if (owners.length !== 1 || !owners[0]?.id) {
        globalG3OddsHistoryImport = {
          status: "skipped",
          reason: owners.length === 0 ? "no_active_owner" : "single_owner_safety_guard",
          active_owners_seen: owners.length,
        };
      } else {
        const dataset = "oddspapi_g3_history_v1:" + owners[0].id;
        const row = await env.DB.prepare(
          "SELECT last_id,status,imported_rows,expected_rows,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
        ).bind(dataset).first<{
          last_id: string | null;
          status: string;
          imported_rows: number;
          expected_rows: number;
          updated_at: string | null;
        }>();
        let plan: Record<string, unknown> = {};
        try {
          const parsed: unknown = JSON.parse(String(row?.last_id ?? "{}"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            plan = parsed as Record<string, unknown>;
          }
        } catch {
          plan = {};
        }
        const stats = plan["stats"] && typeof plan["stats"] === "object" && !Array.isArray(plan["stats"])
          ? plan["stats"] as Record<string, unknown>
          : {};
        globalG3OddsHistoryImport = {
          status: String(row?.status ?? "not_started"),
          phase: String(plan["phase"] ?? "not_started"),
          targets: Array.isArray(plan["targets"]) ? plan["targets"].length : 0,
          tournaments_total: Array.isArray(plan["tournaments"]) ? plan["tournaments"].length : 0,
          tournaments_queried: Number(stats["tournaments_queried"] ?? 0),
          target_fixtures_matched: Number(stats["target_fixtures_matched"] ?? 0),
          historical_fixtures_total: Array.isArray(plan["fixtures"]) ? plan["fixtures"].length : 0,
          historical_fixtures_queried: Number(stats["historical_fixtures_queried"] ?? 0),
          fixtures_with_triplets: Number(stats["fixtures_with_triplets"] ?? 0),
          fixtures_without_triplets: Number(stats["fixtures_without_triplets"] ?? 0),
          quotes_saved: Number(stats["quotes_saved"] ?? row?.imported_rows ?? 0),
          provider_errors: Number(stats["provider_errors"] ?? 0),
          updated_at: row?.updated_at ?? null,
        };
      }
    } catch {
      globalG3OddsHistoryImport = { status: "unavailable" };
    }
  }

  let globalG3FiveDollarHistoryImport: Record<string, unknown> = {
    status: "not_started",
    key_configured: Boolean(env.FIVEDOLLARFOOTBALL_API_KEY?.trim()),
  };
  if (env.DB) {
    try {
      const activeOwners = await env.DB.prepare(
        "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
      ).all<{ id: string }>();
      const owners = activeOwners.results ?? [];
      if (owners.length !== 1 || !owners[0]?.id) {
        globalG3FiveDollarHistoryImport = {
          status: "skipped",
          key_configured: Boolean(env.FIVEDOLLARFOOTBALL_API_KEY?.trim()),
          reason: owners.length === 0 ? "no_active_owner" : "single_owner_safety_guard",
          active_owners_seen: owners.length,
        };
      } else {
        const dataset = "fivedollar_community_g3_history_v1:" + owners[0].id;
        const row = await env.DB.prepare(
          "SELECT last_id,status,imported_rows,expected_rows,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
        ).bind(dataset).first<{
          last_id: string | null;
          status: string;
          imported_rows: number;
          expected_rows: number;
          updated_at: string | null;
        }>();
        let plan: Record<string, unknown> = {};
        try {
          const parsed: unknown = JSON.parse(String(row?.last_id ?? "{}"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            plan = parsed as Record<string, unknown>;
          }
        } catch {
          plan = {};
        }
        const stats = plan["stats"] && typeof plan["stats"] === "object" && !Array.isArray(plan["stats"])
          ? plan["stats"] as Record<string, unknown>
          : {};
        globalG3FiveDollarHistoryImport = {
          key_configured: Boolean(env.FIVEDOLLARFOOTBALL_API_KEY?.trim()),
          status: String(row?.status ?? "not_started"),
          phase: String(plan["phase"] ?? "not_started"),
          country_pack: "EG",
          targets: Array.isArray(plan["targets"]) ? plan["targets"].length : 0,
          league_name: String(plan["league_name"] ?? ""),
          pages_queried: Number(stats["pages_queried"] ?? 0),
          provider_requests_made: Number(stats["provider_requests_made"] ?? 0),
          pages_total: Number(plan["pages_total"] ?? 0),
          provider_fixtures_seen: Number(stats["provider_fixtures_seen"] ?? 0),
          matched_targets: Number(stats["matched_targets"] ?? 0),
          ambiguous_targets: Number(stats["ambiguous_targets"] ?? 0),
          unmatched_targets: Number(stats["unmatched_targets"] ?? 0),
          historical_fixtures_queried: Number(stats["historical_fixtures_queried"] ?? 0),
          fixtures_with_triplets: Number(stats["fixtures_with_triplets"] ?? 0),
          fixtures_without_triplets: Number(stats["fixtures_without_triplets"] ?? 0),
          quotes_saved: Number(stats["quotes_saved"] ?? row?.imported_rows ?? 0),
          updated_at: row?.updated_at ?? null,
        };
      }
    } catch {
      globalG3FiveDollarHistoryImport = {
        status: "unavailable",
        key_configured: Boolean(env.FIVEDOLLARFOOTBALL_API_KEY?.trim()),
      };
    }
  }

  let globalG3OddsHistoryScheduler: Record<string, unknown> = {
    status: "not_run",
  };
  if (env.DB) {
    try {
      const activeOwners = await env.DB.prepare(
        "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
      ).all<{ id: string }>();
      const owners = activeOwners.results ?? [];
      if (owners.length !== 1 || !owners[0]?.id) {
        globalG3OddsHistoryScheduler = {
          status: "skipped",
          reason: owners.length === 0 ? "no_active_owner" : "single_owner_safety_guard",
          active_owners_seen: owners.length,
        };
      } else {
        const dataset = "oddspapi_g3_scheduler_v1:" + owners[0].id;
        const row = await env.DB.prepare(
          "SELECT last_id,status,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
        ).bind(dataset).first<{
          last_id: string | null;
          status: string;
          updated_at: string | null;
        }>();
        let state: Record<string, unknown> = {};
        try {
          const parsed: unknown = JSON.parse(String(row?.last_id ?? "{}"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            state = parsed as Record<string, unknown>;
          }
        } catch {
          state = {};
        }
        globalG3OddsHistoryScheduler = {
          status: String(row?.status ?? "not_run"),
          action: state["action"] ?? null,
          phase: state["phase"] ?? null,
          reason: state["reason"] ?? null,
          resume_at: state["resume_at"] ?? null,
          targets: Number(state["targets"] ?? 0),
          tournaments_queried: Number(state["tournaments_queried"] ?? 0),
          tournaments_total: Number(state["tournaments_total"] ?? 0),
          historical_fixtures_queried: Number(state["historical_fixtures_queried"] ?? 0),
          historical_fixtures_total: Number(state["historical_fixtures_total"] ?? 0),
          quotes_saved: Number(state["quotes_saved"] ?? 0),
          provider_errors: Number(state["provider_errors"] ?? 0),
          updated_at: row?.updated_at ?? null,
        };
      }
    } catch {
      globalG3OddsHistoryScheduler = { status: "unavailable" };
    }
  }

  // These markers are only written after source-ID/count verification and a clean FK check.
  // Read them from each database so health does not confuse "schema ready" with "data imported".
  const [coreImport, predictionsAImport, predictionsBImport, oddsDependenciesImport, providerOddsImport] =
    await Promise.all([
      inspectD1ImportMarker(env.DB, "core"),
      inspectD1ImportMarker(env.PREDICTIONS_A, "predictions_a"),
      inspectD1ImportMarker(env.PREDICTIONS_B, "predictions_b"),
      inspectD1ImportMarker(env.ODDS, "odds_dependencies"),
      inspectD1ImportMarker(env.ODDS, "provider_odds"),
    ]);
  const userDataMigrated =
    coreImport.complete && predictionsAImport.complete && predictionsBImport.complete;
  const providerOddsMigrated = providerOddsImport.complete;
  const oddsDependenciesMigrated = oddsDependenciesImport.complete;
  const migrationMarkers = {
    core: coreImport.status,
    predictions_a: predictionsAImport.status,
    predictions_b: predictionsBImport.status,
    odds_dependencies: oddsDependenciesImport.status,
    provider_odds: providerOddsImport.status,
  };
  let automaticResultsSync: Record<string, unknown> | null = null;
  let highlightlyResultsSync: Record<string, unknown> | null = null;
  let highlightlyPaginationCursor: Record<string, unknown> = { status: "unavailable" };
  let highlightlyRecentRuns: ReturnType<typeof summarizeD1HighlightlyRunHistory> | null = null;
  try {
    automaticResultsSync = await env.DB?.prepare(
      "SELECT scheduled_at, completed_at, status, due_matches, provider_dates_requested, " +
      "verified_results_saved, void_fixtures, predictions_settled, coupons_settled, provider_errors, summary " +
      "FROM moneyball_result_sync_runs ORDER BY scheduled_at DESC LIMIT 1",
    ).first<Record<string, unknown>>() ?? null;
  } catch {
    automaticResultsSync = null;
  }
  try {
    highlightlyResultsSync = await env.DB?.prepare(
      "SELECT scheduled_at, completed_at, status, due_matches, provider_dates_requested, matched_fixtures, verified_results_saved, provider_errors, summary " +
      "FROM moneyball_highlightly_sync_runs ORDER BY scheduled_at DESC LIMIT 1",
    ).first<Record<string, unknown>>() ?? null;
  } catch {
    highlightlyResultsSync = null;
  }
  if (env.DB) {
    try {
      const cursorRow = await env.DB.prepare(
        "SELECT last_id FROM moneyball_import_state WHERE dataset = ? LIMIT 1",
      ).bind(D1_HIGHLIGHTLY_PAGINATION_CURSOR_DATASET)
        .first<{ last_id: string | null }>();
      highlightlyPaginationCursor = summarizeD1HighlightlyPaginationCursor(cursorRow?.last_id ?? null);
    } catch {
      highlightlyPaginationCursor = { status: "unavailable" };
    }
  }

  if (env.DB) {
    try {
      const recentRuns = await env.DB.prepare(
        "SELECT scheduled_at, completed_at, status, due_matches, provider_dates_requested, matched_fixtures, verified_results_saved, provider_errors, summary " +
        "FROM moneyball_highlightly_sync_runs ORDER BY scheduled_at DESC LIMIT 5",
      ).all<Record<string, unknown>>();
      highlightlyRecentRuns = summarizeD1HighlightlyRunHistory(recentRuns.results ?? []);
    } catch {
      highlightlyRecentRuns = null;
    }
  }

  let automaticResultsRecentRuns: Record<string, unknown>[] | null = null;
  try {
    const recentRuns = await env.DB?.prepare(
      "SELECT scheduled_at, completed_at, status, due_matches, provider_dates_requested, " +
      "verified_results_saved, void_fixtures, predictions_settled, coupons_settled " +
      "FROM moneyball_result_sync_runs ORDER BY scheduled_at DESC LIMIT 10",
    ).all<Record<string, unknown>>();
    // Expose only aggregate counters and timestamps. Do not return run IDs,
    // owner IDs, match/coupon IDs, raw provider errors or raw summary JSON.
    automaticResultsRecentRuns = (recentRuns?.results ?? []).map((row) => ({
      scheduled_at: row["scheduled_at"] ?? null,
      completed_at: row["completed_at"] ?? null,
      status: row["status"] ?? null,
      due_matches: Number(row["due_matches"] ?? 0),
      provider_dates_requested: Number(row["provider_dates_requested"] ?? 0),
      verified_results_saved: Number(row["verified_results_saved"] ?? 0),
      void_fixtures: Number(row["void_fixtures"] ?? 0),
      predictions_settled: Number(row["predictions_settled"] ?? 0),
      coupons_settled: Number(row["coupons_settled"] ?? 0),
    }));
  } catch {
    // Keep health available even if this optional, read-only history query fails.
    automaticResultsRecentRuns = null;
  }

  // Public, read-only aggregate progress for the shared OpenFootball archive.
  // Aggregate all public OpenFootball Europe + World + JSON imports; do not
  // hard-code country lists, which would silently hide newly added countries.
  let openFootballArchive: Record<string, unknown> = {
    enabled: env.APP_ENV === "preview" || env.OPENFOOTBALL_ARCHIVE_ENABLED === "true",
    status: "unavailable",
  };
  try {
    const [cursor, seasons, fixtures] = await Promise.all([
      env.DB?.prepare(
        "SELECT last_id,expected_rows,status,updated_at FROM moneyball_import_state " +
        "WHERE dataset='openfootball_global_archive_v4' LIMIT 1",
      ).first<Record<string, unknown>>(),
      env.DB?.prepare(
        "SELECT COUNT(*) AS league_seasons," +
        "SUM(CASE WHEN status='complete' THEN 1 ELSE 0 END) AS complete," +
        "SUM(CASE WHEN status='running' THEN 1 ELSE 0 END) AS running," +
        "SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) AS errors," +
        "SUM(fixtures_count) AS fixtures_count,MAX(last_synced_at) AS last_synced_at " +
        "FROM mb_european_archive_seasons WHERE archive_source='OpenFootball'",
      ).first<Record<string, unknown>>(),
      env.DB?.prepare(
        "SELECT COUNT(*) AS fixtures_count," +
        "SUM(CASE WHEN UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN') " +
        "AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL THEN 1 ELSE 0 END) AS results_count," +
        "MAX(f.fetched_at) AS last_saved_at " +
        "FROM mb_european_archive_fixtures f INNER JOIN mb_european_archive_seasons s " +
        "ON s.league_id=f.league_id AND s.season=f.season " +
        "WHERE f.source='OpenFootball' AND s.archive_source='OpenFootball'",
      ).first<Record<string, unknown>>(),
    ]);
    const enabled = env.APP_ENV === "preview" || env.OPENFOOTBALL_ARCHIVE_ENABLED === "true";
    const cursorStatus = String(cursor?.["status"] ?? "");
    openFootballArchive = {
      enabled,
      status: !enabled ? "disabled" : cursor ? cursorStatus || "active" : "not_started",
      dataset: "openfootball_global_archive_v4",
      expected_files: Number(cursor?.["expected_rows"] ?? 0),
      last_processed_path: cursor?.["last_id"] ?? null,
      cursor_updated_at: cursor?.["updated_at"] ?? null,
      archive_league_seasons: Number(seasons?.["league_seasons"] ?? 0),
      complete_league_seasons: Number(seasons?.["complete"] ?? 0),
      running_league_seasons: Number(seasons?.["running"] ?? 0),
      failed_league_seasons: Number(seasons?.["errors"] ?? 0),
      imported_fixtures: Number(fixtures?.["fixtures_count"] ?? seasons?.["fixtures_count"] ?? 0),
      imported_results: Number(fixtures?.["results_count"] ?? 0),
      last_import_at: fixtures?.["last_saved_at"] ?? seasons?.["last_synced_at"] ?? null,
    };
  } catch {
    openFootballArchive = {
      enabled: env.APP_ENV === "preview" || env.OPENFOOTBALL_ARCHIVE_ENABLED === "true",
      status: "unavailable",
    };
  }

  let couponReconciliationReadiness: Record<string, unknown>[] | null = null;
  let pendingCouponLegSelections: Record<string, unknown>[] | null = null;
  let pendingCouponLegMatchDiagnostics: Record<string, unknown>[] | null = null;
  let pendingCouponLegHighlightlyDiagnostics: Record<string, unknown>[] | null = null;
  let couponFinanceIntegrity: Record<string, unknown> | null = null;
  let globalCouponSettlementIntegrity: Record<string, unknown> | null = null;
  try {
    const [readiness, pendingSelections, matchDiagnostics, highlightlyDiagnostics] = await Promise.all([
      env.DB?.prepare(buildD1CouponReconciliationReadinessQuery()).all<Record<string, unknown>>(),
      env.DB?.prepare(buildD1PendingCouponLegSelectionDiagnosticsQuery()).all<Record<string, unknown>>(),
      env.DB?.prepare(buildD1PendingCouponLegMatchDiagnosticsQuery()).all<Record<string, unknown>>(),
      env.DB?.prepare(buildD1PendingCouponHighlightlyDiagnosticsQuery()).all<Record<string, unknown>>(),
    ]);
    couponReconciliationReadiness = readiness?.results ?? [];
    pendingCouponLegSelections = pendingSelections?.results ?? [];
    pendingCouponLegMatchDiagnostics = matchDiagnostics?.results ?? [];
    pendingCouponLegHighlightlyDiagnostics = highlightlyDiagnostics?.results ?? [];
  } catch {
    // Health remains available when the optional, read-only coupon diagnostics fail.
    couponReconciliationReadiness = null;
    pendingCouponLegSelections = null;
    pendingCouponLegMatchDiagnostics = null;
    pendingCouponLegHighlightlyDiagnostics = null;
  }

  try {
    couponFinanceIntegrity = await env.DB?.prepare(buildD1CouponFinanceIntegrityQuery())
      .first<Record<string, unknown>>() ?? null;
  } catch {
    // Finance diagnostics are optional and aggregate-only; health remains available.
    couponFinanceIntegrity = null;
  }

  try {
    globalCouponSettlementIntegrity = await env.DB?.prepare(buildD1GlobalCouponSettlementIntegrityQuery())
      .first<Record<string, unknown>>() ?? null;
  } catch {
    // The GLOBAL settlement audit is aggregate-only and must not take down health.
    globalCouponSettlementIntegrity = null;
  }

  let globalG3FiveDollarScheduler: Record<string, unknown> = {
    status: "not_run",
  };
  if (env.DB) {
    try {
      const activeOwners = await env.DB.prepare(
        "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
      ).all<{ id: string }>();
      const owners = activeOwners.results ?? [];
      if (owners.length !== 1 || !owners[0]?.id) {
        globalG3FiveDollarScheduler = {
          status: "skipped",
          reason: owners.length === 0 ? "NO_ACTIVE_OWNER" : "SINGLE_OWNER_SAFETY_GUARD",
          active_owners_seen: owners.length,
        };
      } else {
        const dataset = "fivedollar_community_g3_scheduler_v1:" + owners[0].id;
        const row = await env.DB.prepare(
          "SELECT last_id,status,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
        ).bind(dataset).first<{
          last_id: string | null;
          status: string | null;
          updated_at: string | null;
        }>();
        let diagnostic: Record<string, unknown> = {};
        try {
          const parsed: unknown = JSON.parse(String(row?.last_id ?? "{}"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            diagnostic = parsed as Record<string, unknown>;
          }
        } catch {
          diagnostic = {};
        }
        globalG3FiveDollarScheduler = {
          status: String(row?.status ?? diagnostic["status"] ?? "not_run"),
          action: diagnostic["action"] ?? null,
          phase: diagnostic["phase"] ?? null,
          reason: diagnostic["reason"] ?? null,
          targets: Number(diagnostic["targets"] ?? 0),
          pages_queried: Number(diagnostic["pages_queried"] ?? 0),
          pages_total: Number(diagnostic["pages_total"] ?? 0),
          provider_fixtures_seen: Number(diagnostic["provider_fixtures_seen"] ?? 0),
          matched_targets: Number(diagnostic["matched_targets"] ?? 0),
          historical_fixtures_queried: Number(diagnostic["historical_fixtures_queried"] ?? 0),
          historical_fixtures_total: Number(diagnostic["historical_fixtures_total"] ?? 0),
          quotes_saved: Number(diagnostic["quotes_saved"] ?? 0),
          updated_at: row?.updated_at ?? diagnostic["updated_at"] ?? null,
          active_owners_seen: 1,
        };
      }
    } catch {
      globalG3FiveDollarScheduler = { status: "unavailable" };
    }
  }

  const schemaReady = Object.values(databases).every((database) => database.ready === true);

  // Exercise the SHA-256 and random-token primitives used by login throttling and sessions.
  let authCryptoReady = false;
  let authCryptoError: string | null = null;
  try {
    const digest = await sha256("moneyball-production-auth-crypto-probe");
    const token = randomToken();
    authCryptoReady = digest.length > 0 && token.length >= 32;
  } catch (error) {
    authCryptoReady = false;
    const detail = error as { name?: unknown; code?: unknown; message?: unknown } | null;
    const name = typeof detail?.name === "string" ? detail.name : "UNKNOWN";
    const code = typeof detail?.code === "string" ? detail.code : "";
    authCryptoError = [name, code].filter(Boolean).join("_");
  }

  const ready = schemaReady && authCryptoReady;
  const apiFootballEnv = {
    ...((env.API_FOOTBALL_API_KEY ?? env.API_FOOTBALL_KEY) ? { API_FOOTBALL_KEY: env.API_FOOTBALL_API_KEY ?? env.API_FOOTBALL_KEY } : {}),
    ...(env.API_FOOTBALL_PROXY_URL ? { API_FOOTBALL_EGRESS_URL: env.API_FOOTBALL_PROXY_URL } : {}),
    ...(env.API_FOOTBALL_PROXY_TOKEN ? { API_FOOTBALL_EGRESS_TOKEN: env.API_FOOTBALL_PROXY_TOKEN } : {}),
  };
  return jsonResponse({
    release_marker: "GLOBAL_HISTORY_SCOPE_FIX_2026-12-23_R4",
    history_fk_batch_isolation: true,
    history_partial_row_recovery: true,
    ok: ready,
    auth_crypto_ready: authCryptoReady,
    api_football_key_configured: isApiFootballConfigured(apiFootballEnv),
    api_football_transport: apiFootballTransportMode(apiFootballEnv),
    result_providers: [...D1_RESULT_PROVIDERS],
    paused_result_providers: [...D1_PAUSED_RESULT_PROVIDERS],
    highlightly_api_key_configured: Boolean(env.HIGHLIGHTLY_API_KEY),
    football_data_org_token_configured: Boolean(env.FOOTBALL_DATA_ORG_TOKEN?.trim()),
    result_provider_policy: "dual-source-agreement-required",
    oddspapi_key_configured: isOddsPapiKeyConfigured(env.ODDSPAPI_API_KEY),
    propline_api_key_configured: Boolean(env.PROPLINE_API_KEY?.trim()),
    fivedollar_community_api_key_configured: Boolean(env.FIVEDOLLARFOOTBALL_API_KEY?.trim()),
    auth_crypto_error: authCryptoError,
    backend: "cloudflare-d1-free-shards",
    region: "WEUR",
    schema_ready: schemaReady,
    databases,
    openfootball_archive: openFootballArchive,
    global_g3_oddspapi_history_import: globalG3OddsHistoryImport,
    global_g3_fivedollar_community_history_import: globalG3FiveDollarHistoryImport,
    global_g3_fivedollar_community_scheduler: globalG3FiveDollarScheduler,
    global_g3_oddspapi_scheduler: globalG3OddsHistoryScheduler,
    automatic_results_sync: automaticResultsSync,
    automatic_results_recent_runs: automaticResultsRecentRuns,
    highlightly_results_sync: highlightlyResultsSync,
    highlightly_pagination_cursor: highlightlyPaginationCursor,
    highlightly_recent_runs: highlightlyRecentRuns,
    coupon_reconciliation_readiness: couponReconciliationReadiness,
    pending_coupon_leg_selections: pendingCouponLegSelections,
    pending_coupon_leg_match_diagnostics: pendingCouponLegMatchDiagnostics,
    pending_coupon_leg_highlightly_diagnostics: pendingCouponLegHighlightlyDiagnostics,
    coupon_finance_integrity: couponFinanceIntegrity,
    global_coupon_settlement_integrity: globalCouponSettlementIntegrity,
    mode: "verified-import-parallel-cutover-pending",
    migration_markers: migrationMarkers,
    user_data_migrated: userDataMigrated,
    odds_dependencies_migrated: oddsDependenciesMigrated,
    provider_odds_migrated: providerOddsMigrated,
    // Never infer the final production switch from migration markers alone. This requires
    // authenticated Android E2E, owner-isolation and rollback verification plus explicit approval.
    production_cutover: false,
  }, ready ? 200 : 503);
});
