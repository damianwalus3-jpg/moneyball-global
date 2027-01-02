import { defineHandler } from "nitro";
import { apiFootballTransportMode, isApiFootballConfigured } from "../../../utils/api-football-transport";
import { isOddsPapiKeyConfigured } from "../../../utils/d1-oddspapi";
import {
  ODDSRELAY_G3_DATASET_PREFIX,
  summarizeOddsRelayG3PublicHealth,
} from "../../../utils/d1-global-g3-oddsrelay";
import {
  ODDSRELAY_G3_SCHEDULER_DATASET_PREFIX,
  summarizeOddsRelayG3SchedulerTelemetry,
} from "../../../utils/d1-global-g3-oddsrelay-scheduler";
import { D1_PAUSED_RESULT_PROVIDERS, D1_RESULT_PROVIDERS } from "../../../utils/d1-result-provider-list";
import { readD1EuropeanPublicResultsDatasetStatus } from "../../../utils/d1-european-public-results-dataset";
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
  PASSWORD_HASH_ITERATIONS,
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
  "0028_global_prematch_quote_snapshots.sql",
  "0029_global_prematch_quote_snapshots_final6h.sql",
  "0030_global_public_results_archive.sql",
  "0031_auth_rate_limit_table_readiness.sql",
  "0032_provider_odds_observation_history.sql",
  "0033_open_matchday_global_results.sql",
  "0034_europe_pending_prediction_refresh_idx.sql",
  "0035_coupon_legs_owner_prediction_idx.sql",
  "0036_european_coupon_proposals_and_public_results.sql",
  "0037_coupon_page_ledger_lookup.sql",
  "0038_provider_odds_observation_latest_lookup.sql",
  "0039_drop_memory_heavy_odds_observation_index.sql",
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
    const isPrimaryDatabase = name === "moneyball-global-db" || name === "moneyball-preview-main";
    const archiveSearchMarkers = isPrimaryDatabase
      ? await db.prepare(
        "SELECT COUNT(*) AS count FROM mb_european_archive_fts_migrations WHERE name IN (?,?)",
      ).bind(
        "0040_european_archive_fixtures_team_trigram_fts",
        "0040_european_public_results_team_trigram_fts",
      ).first<{ count: number }>()
      : null;
    if (isPrimaryDatabase && Number(archiveSearchMarkers?.count ?? 0) !== 2) {
      missingTables.push("archive_team_trigram_fts_migration_markers");
    }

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
      "moneyball_device_pairing_codes", "moneyball_auth_attempts", "mb_european_archive_catalog",
      "mb_european_archive_seasons", "mb_european_archive_fixtures",
      "mb_european_archive_standings", "api_football_forecasts", "mb_european_archive_fixture_stats",
      "mb_global_public_results", "mb_open_matchday_global_results", "mb_european_public_results",
      "mb_european_archive_fts_migrations", "mb_european_archive_fixtures_team_fts",
      "mb_european_public_results_team_fts",
      "coupon_proposals", "coupon_proposal_legs",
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
      "app_users", "matches", "provider_odds", "provider_odds_observations",
      "global_prematch_quote_snapshots", "global_prematch_quote_snapshots_v2", "moneyball_import_state",
    ]),
  ]);

  const databases = { main, predictions_a: predictionsA, predictions_b: predictionsB, odds };
  const europeanPublicResultsDataset = await readD1EuropeanPublicResultsDatasetStatus(env.DB);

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
        const dataset = "oddspapi_g3_history_v3:" + owners[0].id;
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
          discovery_windows_total: Array.isArray(plan["discovery_windows"]) ? plan["discovery_windows"].length : 0,
          discovery_windows_queried: Number(stats["discovery_windows_queried"] ?? 0),
          // Backward-compatible aliases for the current Android progress panel.
          tournaments_total: Array.isArray(plan["discovery_windows"]) ? plan["discovery_windows"].length : 0,
          tournaments_queried: Number(stats["discovery_windows_queried"] ?? 0),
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

  // Public health exposes only aggregate OddsRelay G3 import progress.
  // Never return the serialized plan, owner identifier, fixture IDs or event IDs.
  let globalG3OddsRelayHistoryImport: Record<string, unknown> = {
    status: "unavailable",
  };
  if (env.DB) {
    try {
      const activeOwners = await env.DB.prepare(
        "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
      ).all<{ id: string }>();
      const owners = activeOwners.results ?? [];
      if (owners.length !== 1 || !owners[0]?.id) {
        globalG3OddsRelayHistoryImport = {
          status: "skipped",
          reason: owners.length === 0 ? "no_active_owner" : "single_owner_safety_guard",
          active_owners_seen: owners.length,
        };
      } else {
        const dataset = ODDSRELAY_G3_DATASET_PREFIX + owners[0].id;
        const row = await env.DB.prepare(
          "SELECT last_id,status,imported_rows,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
        ).bind(dataset).first<{
          last_id: string | null;
          status: string | null;
          imported_rows: number | null;
          updated_at: string | null;
        }>();
        const planSummary = summarizeOddsRelayG3PublicHealth(row ?? null, owners[0].id);
        let schedulerSummary: Record<string, unknown> = {
          status: "not_recorded",
          last_run_at: null,
        };
        try {
          const schedulerRow = await env.DB.prepare(
            "SELECT last_id,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
          ).bind(ODDSRELAY_G3_SCHEDULER_DATASET_PREFIX + owners[0].id).first<{
            last_id: string | null;
            updated_at: string | null;
          }>();
          schedulerSummary = summarizeOddsRelayG3SchedulerTelemetry(schedulerRow ?? null);
        } catch {
          schedulerSummary = { status: "unavailable", last_run_at: null };
        }
        globalG3OddsRelayHistoryImport = {
          ...planSummary,
          scheduler: schedulerSummary,
        };
      }
    } catch {
      globalG3OddsRelayHistoryImport = { status: "unavailable" };
    }
  }

  // Public health reports aggregate API-Football G3 progress only. The
  // serialized owner plan, fixture IDs and owner identifiers never leave D1.
  let globalG3ApiFootballRecentHistory: Record<string, unknown> = {
    status: "unavailable",
  };
  if (env.DB) {
    try {
      const activeOwners = await env.DB.prepare(
        "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
      ).all<{ id: string }>();
      const owners = activeOwners.results ?? [];
      if (owners.length !== 1 || !owners[0]?.id) {
        globalG3ApiFootballRecentHistory = {
          status: "skipped",
          reason: owners.length === 0 ? "no_active_owner" : "single_owner_safety_guard",
          active_owners_seen: owners.length,
        };
      } else {
        const dataset = "api_football_global_g3_recent_odds_v1:" + owners[0].id;
        const row = await env.DB.prepare(
          "SELECT last_id,status,imported_rows,expected_rows,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
        ).bind(dataset).first<{
          last_id: string | null;
          status: string;
          imported_rows: number;
          expected_rows: number;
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
        const targets = Array.isArray(state["targets"]) ? state["targets"] : [];
        const processedIds = new Set(
          Array.isArray(state["processed_target_ids"])
            ? state["processed_target_ids"].map(String)
            : [],
        );
        const processedCount = targets.filter((target) =>
          Boolean(target && typeof target === "object" &&
            processedIds.has(String((target as Record<string, unknown>)["id"] ?? "")))
        ).length;
        globalG3ApiFootballRecentHistory = {
          status: String(row?.status ?? "not_started"),
          phase: "recent_history",
          window_days: 7,
          targets_total: targets.length,
          targets_processed: processedCount,
          targets_pending: Math.max(0, targets.length - processedCount),
          fixtures_processed_total: Number(state["fixtures_processed_total"] ?? 0),
          fixtures_with_quotes_total: Number(state["fixtures_with_quotes_total"] ?? 0),
          quotes_saved_total: Number(state["quotes_saved_total"] ?? row?.imported_rows ?? 0),
          last_step_requests: Number(state["last_step_requests"] ?? 0),
          last_step_quotes_saved: Number(state["last_step_quotes_saved"] ?? 0),
          provider_cooldown_until: state["provider_cooldown_until"] ?? null,
          provider_cooldown_reason: state["provider_cooldown_reason"] ?? null,
          last_step_at: state["last_step_at"] ?? null,
          last_step_reason: state["last_step_reason"] ?? null,
          updated_at: row?.updated_at ?? null,
        };
      }
    } catch {
      globalG3ApiFootballRecentHistory = { status: "unavailable" };
    }
  }

  const globalG3FiveDollarHistoryImport: Record<string, unknown> = {
    status: "disabled_by_policy",
    reason: "GLOBAL_COUNTRY_EXCLUDED_BY_POLICY",
    excluded_country: "Egypt",
  };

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
          historical_odds_requests: Number(state["historical_odds_requests"] ?? 0),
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
  // Only aggregated provider catalogue and refresh diagnostics are exposed.
  // Never return the owner id, API key, or raw provider payload.
  let globalPropLineOddsScheduler: Record<string, unknown> = {
    status: "not_run",
  };
  if (env.DB) {
    try {
      const activeOwners = await env.DB.prepare(
        "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
      ).all<{ id: string }>();
      const owners = activeOwners.results ?? [];
      if (owners.length !== 1 || !owners[0]?.id) {
        globalPropLineOddsScheduler = {
          status: "skipped",
          reason: owners.length === 0 ? "no_active_owner" : "single_owner_safety_guard",
          active_owners_seen: owners.length,
        };
      } else {
        const dataset = "propline_global_odds_scheduler_v1:" + owners[0].id;
        const row = await env.DB.prepare(
          "SELECT last_id,status,updated_at,imported_rows,expected_rows FROM moneyball_import_state WHERE dataset=? LIMIT 1",
        ).bind(dataset).first<{
          last_id: string | null;
          status: string;
          updated_at: string | null;
          imported_rows: number;
          expected_rows: number;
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
        globalPropLineOddsScheduler = {
          status: String(row?.status ?? "not_run"),
          slot: Number(state["slot"] ?? 0),
          cursor: Number(state["cursor"] ?? 0),
          total_scopes: Number(state["total_scopes"] ?? 0),
          scopes_queried: Number(state["scopes_queried"] ?? 0),
          matches_seen: Number(state["matches_seen"] ?? 0),
          matches_queried: Number(state["matches_queried"] ?? 0),
          requests: Number(state["requests"] ?? 0),
          quotes_saved: Number(state["quotes_saved"] ?? row?.imported_rows ?? 0),
          provider_fixtures: Number(state["provider_fixtures"] ?? 0),
          fixtures_with_quotes: Number(state["fixtures_with_quotes"] ?? 0),
          bookmaker_names: Array.isArray(state["bookmaker_names"])
            ? state["bookmaker_names"].slice(0, 20)
            : [],
          available_soccer_sport_catalog: Array.isArray(state["available_soccer_sport_catalog"])
            ? state["available_soccer_sport_catalog"].slice(0, 150)
            : [],
          unsupported_scopes: Array.isArray(state["unsupported_scopes"])
            ? state["unsupported_scopes"].slice(0, 60)
            : [],
          provider_status: state["provider_status"] ?? null,
          error: state["error"] ?? null,
          updated_at: row?.updated_at ?? null,
        };
      }
    } catch {
      globalPropLineOddsScheduler = { status: "unavailable" };
    }
  }

  // EUROPA-only PropLine scheduler health. Expose aggregate counters only.
  let europePropLineOddsScheduler: Record<string, unknown> = {
    status: "not_run",
  };
  if (env.DB) {
    try {
      const activeOwners = await env.DB.prepare(
        "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
      ).all<{ id: string }>();
      const owners = activeOwners.results ?? [];
      if (owners.length !== 1 || !owners[0]?.id) {
        europePropLineOddsScheduler = {
          status: "skipped",
          reason: owners.length === 0 ? "no_active_owner" : "single_owner_safety_guard",
          active_owners_seen: owners.length,
        };
      } else {
        const dataset = "propline_europe_odds_scheduler_v1:" + owners[0].id;
        const row = await env.DB.prepare(
          "SELECT last_id,status,updated_at,imported_rows,expected_rows FROM moneyball_import_state WHERE dataset=? LIMIT 1",
        ).bind(dataset).first<{
          last_id: string | null;
          status: string;
          updated_at: string | null;
          imported_rows: number;
          expected_rows: number;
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
        europePropLineOddsScheduler = {
          status: String(row?.status ?? "not_run"),
          slot: Number(state["slot"] ?? 0),
          cursor: Number(state["cursor"] ?? 0),
          total_scopes: Number(state["total_scopes"] ?? 0),
          scopes_queried: Number(state["scopes_queried"] ?? 0),
          matches_seen: Number(state["matches_seen"] ?? 0),
          matches_queried: Number(state["matches_queried"] ?? 0),
          requests: Number(state["requests"] ?? 0),
          quotes_saved: Number(state["quotes_saved"] ?? row?.imported_rows ?? 0),
          provider_fixtures: Number(state["provider_fixtures"] ?? 0),
          fixtures_with_quotes: Number(state["fixtures_with_quotes"] ?? 0),
          bookmaker_names: Array.isArray(state["bookmaker_names"])
            ? state["bookmaker_names"].slice(0, 20)
            : [],
          unsupported_scopes: Array.isArray(state["unsupported_scopes"])
            ? state["unsupported_scopes"].slice(0, 40)
            : [],
          provider_status: state["provider_status"] ?? null,
          request_ceiling_per_slot: 7,
          daily_request_ceiling: 336,
          combined_global_daily_ceiling: 960,
          provider_free_daily_limit: 1000,
          error: state["error"] ?? null,
          updated_at: row?.updated_at ?? null,
        };
      }
    } catch {
      europePropLineOddsScheduler = { status: "unavailable" };
    }
  }

  // Aggregate-only diagnostics for the independent GLOBAL seven-day fixture reader.
  // Never expose the owner ID or raw provider HTML.
  let globalFootyNomadFixtureScheduler: Record<string, unknown> = {
    status: "not_run",
  };
  if (env.DB) {
    try {
      const activeOwners = await env.DB.prepare(
        "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
      ).all<{ id: string }>();
      const owners = activeOwners.results ?? [];
      if (owners.length !== 1 || !owners[0]?.id) {
        globalFootyNomadFixtureScheduler = {
          status: "skipped",
          reason: owners.length === 0 ? "no_active_owner" : "single_owner_safety_guard",
          active_owners_seen: owners.length,
        };
      } else {
        const dataset = "global_footynomad_fixture_scheduler_v1:" + owners[0].id;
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
        globalFootyNomadFixtureScheduler = {
          status: String(row?.status ?? "not_run"),
          slot: Number(state["slot"] ?? 0),
          window_day_start: state["window_day_start"] ?? null,
          window_day_end_exclusive: state["window_day_end_exclusive"] ?? null,
          pages_requested: Number(state["pages_requested"] ?? 0),
          pages_succeeded: Number(state["pages_succeeded"] ?? 0),
          pages_failed: Number(state["pages_failed"] ?? 0),
          failed_dates: Array.isArray(state["failed_dates"])
            ? state["failed_dates"].map(value => String(value).slice(0, 10)).slice(0, 7)
            : [],
          fixtures_seen: Number(state["fixtures_seen"] ?? 0),
          fixtures_inserted: Number(state["fixtures_inserted"] ?? 0),
          fixtures_updated: Number(state["fixtures_updated"] ?? 0),
          fixtures_reused: Number(state["fixtures_reused"] ?? 0),
          ambiguous_fixtures: Number(state["ambiguous_fixtures"] ?? 0),
          odds_matches_mirrored: Number(state["odds_matches_mirrored"] ?? 0),
          error: state["error"] ?? null,
          updated_at: row?.updated_at ?? null,
        };
      }
    } catch {
      globalFootyNomadFixtureScheduler = { status: "unavailable" };
    }
  }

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
    const [cursor, seasons, fixtures, failedSeasons] = await Promise.all([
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
      // A deliberately small, read-only and public-safe diagnostic: archive
      // source names and provider error codes only. No raw detail, fixture IDs,
      // owner IDs or user/account data are returned.
      env.DB?.prepare(
        "SELECT season,country,league_name,last_error_code,last_error_detail " +
        "FROM mb_european_archive_seasons " +
        "WHERE archive_source='OpenFootball' AND status='error' " +
        "ORDER BY season DESC,country,league_name LIMIT 10",
      ).all<Record<string, unknown>>(),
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
      failed_seasons: (failedSeasons?.results ?? []).map((row) => {
        const detail = String(row["last_error_detail"] ?? "").trim();
        const errorReason = detail === "INVALID_OR_EMPTY_SEASON_FILE"
          ? "SOURCE_FORMAT_NOT_RECOGNIZED"
          : detail === "HTTP_404"
            ? "SOURCE_FILE_NOT_FOUND"
            : /^HTTP_429$|^HTTP_5\d\d$|timeout|network|fetch failed/i.test(detail)
              ? "UPSTREAM_TRANSIENT"
              : detail ? "OTHER_IMPORT_ERROR" : "UNKNOWN";
        return {
          season: Number(row["season"] ?? 0),
          country: String(row["country"] ?? "").slice(0, 100),
          league: String(row["league_name"] ?? "").slice(0, 120),
          error_code: String(row["last_error_code"] ?? "UNKNOWN").slice(0, 80),
          error_reason: errorReason,
        };
      }),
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

  // This separately attributed CC BY 4.0 dataset is supplemental GLOBAL
  // match-result history; its records never enter bookmaker odds or G3 tables.
  let globalPublicResultsDataset: Record<string, unknown> = {
    enabled: env.APP_ENV === "preview" || env.OPENFOOTBALL_ARCHIVE_ENABLED === "true",
    status: "unavailable",
  };
  try {
    const [cursor, totals, completed] = await Promise.all([
      env.DB?.prepare(
        "SELECT last_id,imported_rows,expected_rows,status,updated_at FROM moneyball_import_state " +
        "WHERE dataset='football_results_dataset_cc_by4_global_v1' LIMIT 1",
      ).first<Record<string, unknown>>(),
      env.DB?.prepare(
        "SELECT COUNT(*) AS results,COUNT(DISTINCT league_key) AS leagues," +
        "COUNT(DISTINCT country) AS countries,COUNT(DISTINCT league_key||'|'||season_label) AS league_seasons," +
        "MAX(imported_at) AS last_import_at FROM mb_global_public_results",
      ).first<Record<string, unknown>>(),
      env.DB?.prepare(
        "SELECT COUNT(*) AS complete FROM moneyball_import_state " +
        "WHERE dataset LIKE 'football_results_dataset_cc_by4_global_v1:%' AND status='complete'",
      ).first<Record<string, unknown>>(),
    ]);
    const enabled = env.APP_ENV === "preview" || env.OPENFOOTBALL_ARCHIVE_ENABLED === "true";
    globalPublicResultsDataset = {
      enabled,
      status: String(cursor?.["status"] ?? "not_started"),
      dataset: "football-results-dataset",
      source_name: "Football Results Dataset by ddevetak",
      source_license: "CC BY 4.0",
      source_license_url: "https://creativecommons.org/licenses/by/4.0/",
      source_modifications: "Thirteen allow-listed senior mens GLOBAL competitions; exact non-overlapping seasons starting in 2024; normalized to UTC full-time results.",
      expected_files: Number(cursor?.["expected_rows"] ?? 13),
      completed_files: Number(completed?.["complete"] ?? 0),
      imported_results: Number(totals?.["results"] ?? 0),
      leagues: Number(totals?.["leagues"] ?? 0),
      countries: Number(totals?.["countries"] ?? 0),
      league_seasons: Number(totals?.["league_seasons"] ?? 0),
      last_processed_league: cursor?.["last_id"] ?? null,
      last_import_at: totals?.["last_import_at"] ?? null,
      updated_at: cursor?.["updated_at"] ?? null,
    };
  } catch {
    globalPublicResultsDataset = {
      enabled: env.APP_ENV === "preview" || env.OPENFOOTBALL_ARCHIVE_ENABLED === "true",
      status: "unavailable",
      source_license: "CC BY 4.0",
      source_license_url: "https://creativecommons.org/licenses/by/4.0/",
      source_modifications: "Five allow-listed senior mens GLOBAL leagues; seasons starting in 2024; normalized to UTC full-time results.",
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

  const globalG3FiveDollarScheduler: Record<string, unknown> = {
    status: "disabled_by_policy",
    reason: "GLOBAL_COUNTRY_EXCLUDED_BY_POLICY",
    excluded_country: "Egypt",
  };

  // Open-Matchday is a separate private, non-commercial GLOBAL archive/feed.
  // Its rows are read only by GLOBAL history and its named fresh odds are stored
  // separately in the ODDS database as provider=Open-Matchday.
  let openMatchdayGlobal: Record<string, unknown> = { status: "unavailable" };
  try {
    const [cursor, totals, fixtures, odds, embeddedOdds] = await Promise.all([
      env.DB?.prepare(
        "SELECT last_id,imported_rows,expected_rows,status,updated_at FROM moneyball_import_state " +
        "WHERE dataset='openmatchday_global_2026_27_v1' LIMIT 1",
      ).first<Record<string, unknown>>(),
      env.DB?.prepare(
        "SELECT COUNT(*) AS results,COUNT(DISTINCT league_key) AS leagues," +
        "COUNT(DISTINCT country) AS countries,MAX(imported_at) AS last_import_at " +
        "FROM mb_open_matchday_global_results",
      ).first<Record<string, unknown>>(),
      env.DB?.prepare(
        "SELECT COUNT(*) AS fixtures,COUNT(DISTINCT country) AS countries," +
        "MAX(fetched_at) AS last_feed_fetch_at FROM moneyball_global_fixture_feed WHERE source='Open-Matchday'",
      ).first<Record<string, unknown>>(),
      env.ODDS?.prepare(
        "SELECT COUNT(*) AS quotes,COUNT(DISTINCT match_id) AS fixtures," +
        "COUNT(DISTINCT bookmaker) AS bookmakers,MAX(captured_at) AS last_quote_capture_at " +
        "FROM provider_odds WHERE provider='Open-Matchday'",
      ).first<Record<string, unknown>>(),
      env.DB?.prepare(
        "SELECT COUNT(*) AS fixtures,COALESCE(SUM(quote_count),0) AS quotes," +
        "COUNT(CASE WHEN quote_count>0 THEN 1 END) AS quoted_fixtures," +
        "MAX(odds_update_utc) AS last_source_price_update_at " +
        "FROM (SELECT external_id," +
        "COALESCE(json_array_length(CASE WHEN json_valid(raw) THEN json_extract(raw,'$.odds_quotes') ELSE '[]' END),0) AS quote_count," +
        "CASE WHEN json_valid(raw) THEN json_extract(raw,'$.odds_update_utc') END AS odds_update_utc " +
        "FROM moneyball_global_fixture_feed WHERE source='Open-Matchday')",
      ).first<Record<string, unknown>>(),
    ]);
    const completed = await env.DB?.prepare(
      "SELECT COUNT(*) AS complete FROM moneyball_import_state " +
      "WHERE dataset LIKE 'openmatchday_global_2026_27_v1:%' AND status='complete'",
    ).first<Record<string, unknown>>();
    openMatchdayGlobal = {
      status: String(cursor?.["status"] ?? "not_started"),
      source: "open-matchday",
      source_license: "NON_COMMERCIAL_PERSONAL",
      source_license_url: "https://github.com/oladeeayo/open-matchday/blob/master/DISCLAIMER.md",
      expected_leagues: Number(cursor?.["expected_rows"] ?? 0),
      completed_leagues: Number(completed?.["complete"] ?? 0),
      last_processed_league: cursor?.["last_id"] ?? null,
      history_results: Number(totals?.["results"] ?? 0),
      history_leagues: Number(totals?.["leagues"] ?? 0),
      history_countries: Number(totals?.["countries"] ?? 0),
      last_history_import_at: totals?.["last_import_at"] ?? null,
      fixture_feed_rows: Number(fixtures?.["fixtures"] ?? 0),
      fixture_countries: Number(fixtures?.["countries"] ?? 0),
      last_feed_fetch_at: fixtures?.["last_feed_fetch_at"] ?? null,
      // Embedded rows have only reached the raw GLOBAL feed. They become
      // provider odds and G4 evidence after the authenticated GLOBAL scan.
      embedded_named_bookmaker_quotes: Number(embeddedOdds?.["quotes"] ?? 0),
      embedded_quoted_fixtures: Number(embeddedOdds?.["quoted_fixtures"] ?? 0),
      last_embedded_source_price_update_at: embeddedOdds?.["last_source_price_update_at"] ?? null,
      named_bookmaker_quotes: Number(odds?.["quotes"] ?? 0),
      quoted_fixtures: Number(odds?.["fixtures"] ?? 0),
      named_bookmakers: Number(odds?.["bookmakers"] ?? 0),
      last_quote_capture_at: odds?.["last_quote_capture_at"] ?? null,
      updated_at: cursor?.["updated_at"] ?? null,
    };
  } catch {
    openMatchdayGlobal = {
      status: "unavailable",
      source: "open-matchday",
      source_license: "NON_COMMERCIAL_PERSONAL",
    };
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

  const passwordHashReady = PASSWORD_HASH_ITERATIONS <= 100_000;
  const ready = schemaReady && authCryptoReady && passwordHashReady;
  const apiFootballEnv = {
    ...((env.API_FOOTBALL_API_KEY ?? env.API_FOOTBALL_KEY) ? { API_FOOTBALL_KEY: env.API_FOOTBALL_API_KEY ?? env.API_FOOTBALL_KEY } : {}),
    ...(env.API_FOOTBALL_PROXY_URL ? { API_FOOTBALL_EGRESS_URL: env.API_FOOTBALL_PROXY_URL } : {}),
    ...(env.API_FOOTBALL_PROXY_TOKEN ? { API_FOOTBALL_EGRESS_TOKEN: env.API_FOOTBALL_PROXY_TOKEN } : {}),
  };
  return jsonResponse({
    release_marker: "GLOBAL_CC_BY4_RESULTS_ARCHIVE_2026-12-28_R1",
    history_fk_batch_isolation: true,
    history_partial_row_recovery: true,
    ok: ready,
    auth_crypto_ready: authCryptoReady,
    password_hash_ready: passwordHashReady,
    password_hash_algorithm: "PBKDF2-SHA256",
    password_hash_iterations: PASSWORD_HASH_ITERATIONS,
    api_football_key_configured: isApiFootballConfigured(apiFootballEnv),
    api_football_transport: apiFootballTransportMode(apiFootballEnv),
    result_providers: [...D1_RESULT_PROVIDERS],
    paused_result_providers: [...D1_PAUSED_RESULT_PROVIDERS],
    highlightly_api_key_configured: Boolean(env.HIGHLIGHTLY_API_KEY),
    football_data_org_token_configured: Boolean(env.FOOTBALL_DATA_ORG_TOKEN?.trim()),
    result_provider_policy: "dual-source-agreement-required",
    oddspapi_key_configured: isOddsPapiKeyConfigured(env.ODDSPAPI_API_KEY),
    propline_api_key_configured: Boolean(env.PROPLINE_API_KEY?.trim()),
    auth_crypto_error: authCryptoError,
    backend: "cloudflare-d1-free-shards",
    region: "WEUR",
    schema_ready: schemaReady,
    databases,
    openfootball_archive: openFootballArchive,
    european_public_results_dataset: europeanPublicResultsDataset,
    global_public_results_dataset: globalPublicResultsDataset,
    global_open_matchday: openMatchdayGlobal,
    global_g3_oddspapi_history_import: globalG3OddsHistoryImport,
    global_g3_oddsrelay_history_import: globalG3OddsRelayHistoryImport,
    global_g3_apifootball_recent_history: globalG3ApiFootballRecentHistory,
    global_g3_fivedollar_community_history_import: globalG3FiveDollarHistoryImport,
    global_g3_fivedollar_community_scheduler: globalG3FiveDollarScheduler,
    global_g3_oddspapi_scheduler: globalG3OddsHistoryScheduler,
    global_propline_odds_scheduler: globalPropLineOddsScheduler,
    europe_propline_odds_scheduler: europePropLineOddsScheduler,
    global_footynomad_fixture_scheduler: globalFootyNomadFixtureScheduler,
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
