import type { CouponFinanceSummary, CouponPageData, DashboardSelectedPick, DashboardSummary } from "./db";
import type { CouponMarketCalibrationProfile } from "@/lib/coupon-market-calibration";
import type { CouponOddsObservation } from "@/lib/coupon-market-observation";
import type { ChronologicalCouponBacktestResult } from "@/lib/coupon-chronological-backtest";
import type { BankrollTransaction, Coupon, CouponLeg, JackpotEntry, Match, MatchResult, Market, Prediction, ScanRun, TableName, TrackerCategory, TrackerCategorySummary, TransactionType } from "./types";
import {
  brusselsDateKey,
  fetchBrowserApiFootballHistoryBatch,
  readBrowserApiFootballKey,
  prepareBrowserApiFootballScanInput,
  reconcileBrowserApiFootballOddsCursor,
  restoreBrowserApiFootballOddsCursor,
  snapshotBrowserApiFootballOddsCursor,
  type ApiFootballScanScope,
  type BrowserOddsInput,
} from "./api-football-browser";
import {
  assertBrowserApiFootballScanStagingAvailable,
  clearPendingBrowserApiFootballScan,
  loadPendingBrowserApiFootballScan,
  loadPendingBrowserApiFootballHistoryProgress,
  advancePendingBrowserApiFootballHistoryProgress,
  savePendingBrowserApiFootballScan,
} from "./api-football-scan-staging";

export type D1CouponType = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA";

export interface D1CouponWriteOptions {
  requestId: string;
  namePrefix: string;
  nameStartNumber?: number;
  couponType: D1CouponType;
  scanRunId?: string | null;
  stake: 5 | 0;
  notes?: string | null;
  targetLegs: 1 | 3;
  scanScope?: "europe" | "global";
  targetDate?: string;
  bootstrapG6?: boolean;
  outcomeOnly?: boolean;
}

export interface D1CouponWriteResult {
  couponIds: string[];
  created: number;
  idempotentReplay: boolean;
}

export interface D1EuropeanCouponOddsBackfillCursor {
  coupon_created_at: string;
  coupon_id: string;
  leg_number: number;
}

export interface D1EuropeanCouponOddsBackfillResult {
  ok: boolean;
  eligible_legs: number;
  checked_legs: number;
  updated_legs: number;
  no_historical_quote: number;
  invalid_market: number;
  already_filled: number;
  write_errors: number;
  has_more: boolean;
  next_cursor: D1EuropeanCouponOddsBackfillCursor | null;
  combined_odds_recalculated: false;
  bankroll_changed: false;
  settlement_status_changed: false;
}

/**
 * One-time, idempotent recovery for legacy EUROPA PAPER coupon legs. The
 * Worker only fills NULL prices from immutable observations known at coupon
 * creation time; it never reprices an existing leg or changes finance/results.
 */
export async function backfillD1EuropeanPaperCouponOdds(
  cursor?: D1EuropeanCouponOddsBackfillCursor | null,
): Promise<D1EuropeanCouponOddsBackfillResult> {
  return await d1Request<D1ApiEnvelope & D1EuropeanCouponOddsBackfillResult>(
    "/api/d1/coupons/odds-backfill",
    { method: "POST", body: JSON.stringify(cursor ? { cursor } : {}) },
  );
}

export interface D1CouponCancelResult {
  couponId: string;
  status: "cancelled";
  refund: number;
  balance: number | null;
  idempotentReplay: boolean;
}

export interface D1CouponHistoryCleanupResult {
  history_start: string;
  deleted_coupons: number;
  before_start: number;
  extra: number;
  other: number;
  tadzia_preserved: number;
  deleted_coupon_legs: number;
  jackpot_entries_deleted: number;
  bankroll_transactions_detached: number;
  bankroll_amounts_changed: boolean;
  predictions_and_match_results_deleted: boolean;
}

export interface D1JackpotHistoryCleanupResult {
  deleted_coupons: number;
  deleted_coupon_legs: number;
  jackpot_entries_deleted: number;
  bankroll_transactions_detached: number;
  idempotency_receipts_deleted: number;
  previous_coupon_count: number;
  previous_registry_entry_count: number;
  previous_linked_ledger_rows: number;
  previous_idempotency_receipts: number;
  bankroll_amounts_changed: false;
  bankroll_balances_changed: false;
  predictions_and_match_results_deleted: false;
  other_coupon_types_deleted: false;
}

export interface D1CouponReconcileResult {
  couponId: string;
  status: "pending" | "won" | "lost" | "void";
  legs: number;
  pendingLegs: number;
  odds: number | null;
  potentialReturn: number | null;
  payout: number | null;
  balance: number | null;
  officialFinance: boolean;
}

interface D1ApiEnvelope {
  ok?: boolean;
  error?: string;
  message?: string;
  [key: string]: unknown;
}

export interface D1PredictionsPageCursor {
  created_at: string;
  id: string;
}
export interface D1PredictionsPage {
  rows: Prediction[];
  matches: Match[];
  has_more: boolean;
  next_cursor: D1PredictionsPageCursor | null;
  total_count: number;
  pending_count: number;
  won: number;
  settled: number;
}
export interface D1PredictionPageArgs {
  market: Market;
  modelScope: "current" | "all";
  verdict: "all" | "WYBRANY" | "ODRZUCONY";
  search: string;
  cursor: D1PredictionsPageCursor | null;
}
export async function fetchD1PredictionsPage(args: D1PredictionPageArgs): Promise<D1PredictionsPage> {
  const params = new URLSearchParams({
    market: args.market,
    model_scope: args.modelScope,
    verdict: args.verdict,
    search: args.search,
    page_size: "50",
  });
  if (args.cursor) {
    params.set("before_created_at", args.cursor.created_at);
    params.set("before_id", args.cursor.id);
  }
  return await d1Request<D1ApiEnvelope & D1PredictionsPage>("/api/d1/predictions-page?" + params.toString());
}
export async function fetchD1PredictionMatches(): Promise<Match[]> {
  const result = await d1Request<D1ApiEnvelope & { matches: Match[] }>("/api/d1/predictions/matches");
  return result.matches ?? [];
}
export async function fetchD1PredictionCouponLegs(predictionIds: string[]): Promise<CouponLeg[]> {
  const ids = [...new Set(predictionIds.filter(Boolean))];
  if (!ids.length) return [];
  const pages = await Promise.all(
    Array.from({ length: Math.ceil(ids.length / 80) }, (_, index) => {
      const chunk = ids.slice(index * 80, (index + 1) * 80);
      return d1Request<D1ApiEnvelope & { legs: CouponLeg[] }>(
        "/api/d1/predictions/coupon-legs?ids=" + encodeURIComponent(chunk.join(",")),
      );
    }),
  );
  const unique = new Map<string, CouponLeg>();
  for (const page of pages) {
    for (const leg of page.legs ?? []) unique.set(leg.id, leg);
  }
  return [...unique.values()];
}
export async function saveD1Prediction(row: Record<string, unknown>, id?: string): Promise<{ id: string; created?: boolean; updated?: boolean }> {
  const result = await d1Request<D1ApiEnvelope & { id: string; created?: boolean; updated?: boolean }>(
    "/api/d1/predictions/save",
    { method: "POST", body: JSON.stringify({ ...(id ? { id } : {}), row }) },
  );
  return { id: result.id, ...(result.created === undefined ? {} : { created: result.created }), ...(result.updated === undefined ? {} : { updated: result.updated }) };
}
export async function updateD1Prediction(id: string, patch: Record<string, unknown>): Promise<void> {
  await saveD1Prediction(patch, id);
}
export async function deleteD1Prediction(id: string): Promise<void> {
  await d1Request<D1ApiEnvelope>("/api/d1/predictions/delete", {
    method: "POST",
    body: JSON.stringify({ id }),
  });
}

export interface D1HealthDatabase {
  name: string;
  ready: boolean;
  error?: string;
  migrations_applied?: number;
  migrations_required?: number;
  missing_tables?: string[];
}
export interface D1HealthSyncRun {
  scheduled_at?: string | null;
  completed_at?: string | null;
  status?: string | null;
  due_matches?: number | null;
  out_of_scope_matches?: number | null;
  provider_dates_requested?: number | null;
  provider_pages_fetched?: number | null;
  provider_matches_available?: number | null;
  matched_fixtures?: number | null;
  dual_source_confirmations?: number | null;
  verified_results_saved?: number | null;
  predictions_settled?: number | null;
  coupons_settled?: number | null;
  provider_errors?: string | null;
  summary?: string | null;
}
export interface D1ScanPreflightShardResult {
  binding_present: boolean;
  query_ok: boolean;
  error_code?: string;
  detail?: string;
}

export interface D1ScanPreflightResult {
  ok: true;
  ready: boolean;
  authenticated: boolean;
  session_status: "authenticated" | "unauthenticated" | "unavailable" | "binding_missing" | "worker_environment_unavailable";
  session_error_code?: string | null;
  session_detail?: string | null;
  databases: {
    main: D1ScanPreflightShardResult;
    predictions_a: D1ScanPreflightShardResult;
    predictions_b: D1ScanPreflightShardResult;
    odds: D1ScanPreflightShardResult;
  };
  diagnostic_stage: string;
  diagnostic_code?: string | null;
  checked_at: string;
  no_provider_calls: true;
  no_writes: true;
  [key: string]: unknown;
}

export async function fetchD1ScanPreflight(): Promise<D1ScanPreflightResult> {
  return d1Request<D1ScanPreflightResult>("/api/d1/scan/preflight");
}

export interface D1HealthResponse {
  ok: boolean;
  backend: string;
  region: string;
  schema_ready: boolean;
  auth_crypto_ready: boolean;
  api_football_key_configured: boolean;
  highlightly_api_key_configured?: boolean;
  football_data_org_token_configured?: boolean;
  oddspapi_key_configured?: boolean;
  production_cutover: boolean;
  user_data_migrated: boolean;
  migration_markers?: Record<string, string>;
  odds_dependencies_migrated?: boolean;
  provider_odds_migrated?: boolean;
  databases: Record<string, D1HealthDatabase>;
  automatic_results_sync?: D1HealthSyncRun | null;
  highlightly_results_sync?: D1HealthSyncRun | null;
  http_status?: number;
}
export async function fetchD1Health(): Promise<D1HealthResponse> {
  const response = await fetch("/api/d1/health", {
    credentials: "same-origin",
    cache: "no-store",
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Nie udało się odczytać diagnostyki Cloudflare D1.");
  }
  return { ...(payload as D1HealthResponse), http_status: response.status };
}

export interface D1GlobalG3Metrics {
  sample: number;
  accuracy_percent: number | null;
  brier_score: number | null;
  log_loss: number | null;
  top_label_ece: number | null;
}

export interface D1GlobalG3Report {
  gate: "PASS" | "BLOCKED_INSUFFICIENT_OWNER_HISTORY" | "BLOCKED_MODEL_OR_SAMPLE" | "BLOCKED_MARKET_COMPARISON_UNAVAILABLE";
  owner_verified_history_fixtures: number;
  temperature_calibration_shadow: {
    status: "COMPLETE" | "INSUFFICIENT_DEVELOPMENT";
    selection_method: "MIN_DEVELOPMENT_LOG_LOSS_THEN_BRIER" | "MIN_DEVELOPMENT_ECE_THEN_BRIER";
    candidate_count: number;
    selected_temperature: number | null;
    development_selection_metrics: D1GlobalG3Metrics | null;
    candidates: Array<{
      temperature: number;
      development_brier_score: number | null;
      development_log_loss: number | null;
      development_top_label_ece: number | null;
    }>;
    development: D1GlobalG3Metrics;
    validation: D1GlobalG3Metrics;
    untouched_holdout: D1GlobalG3Metrics;
    holdout_used_for_selection: false;
    validation_used_for_selection: false;
    applied_to_live_scan: false;
  };
  temperature_ece_shadow: {
    status: "COMPLETE" | "INSUFFICIENT_DEVELOPMENT";
    selection_method: "MIN_DEVELOPMENT_LOG_LOSS_THEN_BRIER" | "MIN_DEVELOPMENT_ECE_THEN_BRIER";
    candidate_count: number;
    selected_temperature: number | null;
    development_selection_metrics: D1GlobalG3Metrics | null;
    candidates: Array<{
      temperature: number;
      development_brier_score: number | null;
      development_log_loss: number | null;
      development_top_label_ece: number | null;
    }>;
    development: D1GlobalG3Metrics;
    validation: D1GlobalG3Metrics;
    untouched_holdout: D1GlobalG3Metrics;
    holdout_used_for_selection: false;
    validation_used_for_selection: false;
    applied_to_live_scan: false;
  };
  validation: { targets: number; evaluated: number; model: D1GlobalG3Metrics; baseline: D1GlobalG3Metrics };
  untouched_holdout: { targets: number; evaluated: number; model: D1GlobalG3Metrics; baseline: D1GlobalG3Metrics };
  market_implied_comparison: {
    status: "OWNER_PREMATCH_1X2_QUOTE_CONSENSUS" | "NOT_AVAILABLE";
    sample: number;
    validation_sample: number;
    holdout_sample: number;
    complete_bookmaker_triplets: number;
    validation: D1GlobalG3Metrics;
    untouched_holdout: D1GlobalG3Metrics;
  };
  policy: {
    team_history_max: number;
    team_history_min: number;
    recency_half_life_days: number;
    exact_competition_scope: true;
    past_only: true;
    validation_min: number;
    holdout_min: number;
  };
  source_rows_truncated: boolean;
  shared_archive_history_rows_read: number;
  shared_archive_history_duplicates_ignored: number;
  production_coupon_gate: "NOT_APPROVED_REQUIRES_G4_AND_G6";
}

export interface D1GlobalModelValidationResponse {
  ok: true;
  diagnostic_only: true;
  no_provider_requests_made: true;
  generated_at: string;
  source_rows_fetched: number;
  source_rows_limit: number;
  source_rows_truncated: boolean;
  shared_archive_history_read_status?: string;
  shared_archive_history_read_error?: string | null;
  owner_market_quote_rows_read: number;
  owner_market_quote_rows_linked_by_odds_match_metadata: number;
  owner_market_quote_rows_linked_by_provider_fixture_id: number;
  owner_market_odds_archive_match_rows_read: number;
  owner_market_odds_match_team_pair_candidates: number;
  owner_market_odds_match_scope_match_candidates: number;
  owner_market_odds_match_scope_mismatch_candidates: number;
  owner_market_odds_match_rejected_country_candidates: number;
  owner_market_odds_match_rejected_competition_candidates: number;
  owner_market_odds_match_scope_mismatch_samples: Array<{
    target_country: string;
    odds_country: string;
    target_competition: string;
    odds_competition: string;
    count: number;
  }>;
  owner_market_odds_match_team_name_mismatch_samples: Array<{
    target_home_team: string;
    odds_home_team: string;
    target_away_team: string;
    odds_away_team: string;
    target_country: string;
    odds_country: string;
    target_competition: string;
    odds_competition: string;
    home_team_match: boolean;
    away_team_match: boolean;
    home_shared_tokens: string[];
    away_shared_tokens: string[];
    count: number;
  }>;
  owner_market_odds_match_rejected_kickoff_candidates: number;
  owner_market_odds_match_kickoff_mismatch_samples: Array<{
    target_home_team: string;
    target_away_team: string;
    odds_home_team: string;
    odds_away_team: string;
    target_country: string;
    odds_country: string;
    target_competition: string;
    odds_competition: string;
    kickoff_delta_hours: number;
    odds_kickoff_at: string;
    count: number;
  }>;
  owner_market_odds_match_targets_linked: number;
  owner_market_odds_match_targets_ambiguous: number;
  owner_market_odds_match_candidates_truncated: boolean;
  owner_has_any_saved_market_quotes: boolean;
  owner_market_complete_bookmaker_triplets: number;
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
  report: D1GlobalG3Report;
}

export interface D1GlobalGeneratorReadinessResponse {
  ok: boolean;
  status: "GENERATOR_READY" | "BOOTSTRAP_READY" | "BOOTSTRAP_IN_PROGRESS" | "BLOCKED";
  generator_ready: boolean;
  bootstrap_ready: boolean;
  reasons: string[];
  generated_at: string;
  g3: {
    gate: string;
    history_fixtures: number;
    validation_fixtures: number;
    holdout_fixtures: number;
    market_validation_sample: number;
    market_holdout_sample: number;
    complete_bookmaker_triplets: number;
  };
  g4: {
    gate: "PASS" | "PARTIAL" | "BLOCKED";
    fresh_global_fixtures: number;
    named_bookmakers: number;
    fresh_quote_rows: number;
    complete_1x2_triplets: number;
    fixtures_with_complete_1x2_triplets: number;
  };
  g6: {
    status: "PASS" | "BLOCKED" | "UNAVAILABLE";
    gate: string;
    reasons: string[];
  };
  bootstrap_lock: {
    status: string | null;
    available: boolean;
    updated_at: string | null;
  };
}

/** Re-evaluate the authoritative G3/G4/G6 gates using current D1 production data. */
export async function fetchD1GlobalGeneratorReadiness(): Promise<D1GlobalGeneratorReadinessResponse> {
  return await d1Request<D1ApiEnvelope & D1GlobalGeneratorReadinessResponse>(
    "/api/d1/scan/global-generator-readiness",
  );
}

/** Owner-scoped, read-only GLOBAL G3 diagnostic. It makes no provider/API requests. */
export async function fetchD1GlobalModelValidation(): Promise<D1GlobalModelValidationResponse> {
  return await d1Request<D1ApiEnvelope & D1GlobalModelValidationResponse>(
    "/api/d1/scan/global-model-validation",
  );
}

export interface D1GlobalG3HistoricalOddsImportResponse {
  ok: boolean;
  key_configured: boolean;
  status: string;
  phase: string;
  targets: number;
  discovery_windows_total?: number;
  discovery_windows_queried?: number;
  tournaments_total: number;
  tournaments_queried: number;
  provider_fixtures_seen: number;
  target_fixtures_matched: number;
  ambiguous_targets: number;
  unmatched_targets: number;
  historical_fixtures_total: number;
  historical_fixtures_queried: number;
  next_discovery_at?: string | null;
  historical_odds_requests?: number;
  historical_bookmakers_per_request?: number;
  historical_bookmaker_batches_total?: number;
  historical_bookmaker_batch_cursor?: number;
  historical_requests_per_step_limit?: number;
  fixtures_with_triplets: number;
  fixtures_without_triplets: number;
  quotes_saved: number;
  provider_errors: number;
  provider_plan: "FREE" | "not_checked";
  provider_subscription_price: number | null;
  provider_request_limit: number | null;
  provider_request_count_at_init: number | null;
  provider_bookmakers: string[];
  updated_at: string | null;
  note: string;
  error?: string;
  message?: string;
}

export interface D1GlobalG3ApiFootballOddsHistoryResponse {
  ok: boolean;
  source: "API-Football Pro";
  key_configured: boolean;
  status: string;
  phase: string;
  window_days: number;
  targets_total: number;
  targets_processed: number;
  targets_pending: number;
  fixtures_processed_total: number;
  fixtures_with_quotes_total: number;
  quotes_saved_total: number;
  requests_made?: number;
  daily_requests_remaining?: number;
  fixtures_with_quotes_this_step?: number;
  fixtures_without_quotes_this_step?: number;
  fixtures_rejected_by_source_timestamp?: number;
  quotes_saved_this_step?: number;
  last_step_at?: string | null;
  last_step_reason?: string | null;
  target_snapshot_at?: string | null;
  complete?: boolean;
  note: string;
  error?: string;
  browser_transport?: "device_direct";
  browser_requests_made?: number;
  browser_error?: string | null;
}

/** Run one bounded owner-scoped API-Football Pro seven-day G3 history batch. */
export async function runD1GlobalG3ApiFootballOddsHistoryImport(
  action: "status" | "step" = "step",
): Promise<D1GlobalG3ApiFootballOddsHistoryResponse> {
  const endpoint = "/api/d1/scan/global-g3-apifootball-history";
  const localKey = readBrowserApiFootballKey();
  if (action === "status") {
    const status = await d1Request<D1ApiEnvelope & D1GlobalG3ApiFootballOddsHistoryResponse>(
      endpoint,
      { method: "POST", body: JSON.stringify({ action }) },
    );
    return {
      ...status,
      key_configured: status.key_configured || Boolean(localKey),
      ...(localKey ? { browser_transport: "device_direct" as const } : {}),
    };
  }
  if (action === "step") {
    if (localKey) {
      const targetPage = await d1Request<D1ApiEnvelope & {
        ok: boolean;
        targets?: Array<{ id: string; external_id: string }>;
        targets_total?: number;
        targets_pending?: number;
        status?: string;
        error?: string;
      }>(endpoint, {
        method: "POST",
        body: JSON.stringify({ action: "targets" }),
      });
      const targets = Array.isArray(targetPage.targets) ? targetPage.targets : [];
      if (targetPage.ok && Number(targetPage.targets_pending ?? targets.length) === 0) {
        const status = await d1Request<D1ApiEnvelope & D1GlobalG3ApiFootballOddsHistoryResponse>(
          endpoint,
          { method: "POST", body: JSON.stringify({ action: "status" }) },
        );
        return { ...status, key_configured: true, browser_transport: "device_direct" };
      }
      if (targets.length > 0) {
        const batch = await fetchBrowserApiFootballHistoryBatch(
          targets.map(target => target.external_id),
          localKey,
        );
        if (batch.items.length > 0) {
          const targetByExternalId = new Map(targets.map(target => [target.external_id, target.id]));
          const items = batch.items.flatMap(item => {
            const targetId = targetByExternalId.get(item.external_id);
            return targetId ? [{ target_id: targetId, payload: item.payload }] : [];
          });
          const progress = await d1Request<D1ApiEnvelope & D1GlobalG3ApiFootballOddsHistoryResponse>(
            endpoint,
            {
              method: "POST",
              body: JSON.stringify({ action: "browser_step", items }),
            },
          );
          return {
            ...progress,
            key_configured: true,
            browser_transport: "device_direct",
            browser_requests_made: batch.requests_made,
            browser_error: batch.error?.code ?? null,
            ...(batch.daily_requests_remaining != null ? { daily_requests_remaining: batch.daily_requests_remaining } : {}),
          };
        }
        const status = await d1Request<D1ApiEnvelope & D1GlobalG3ApiFootballOddsHistoryResponse>(
          endpoint,
          { method: "POST", body: JSON.stringify({ action: "status" }) },
        );
        return {
          ...status,
          key_configured: true,
          browser_transport: "device_direct",
          browser_requests_made: 0,
          browser_error: batch.error?.code ?? "NO_BROWSER_ODDS_PAYLOADS",
          ...(batch.daily_requests_remaining != null ? { daily_requests_remaining: batch.daily_requests_remaining } : {}),
        };
      }
    }
  }
  return await d1Request<D1ApiEnvelope & D1GlobalG3ApiFootballOddsHistoryResponse>(
    endpoint,
    {
      method: "POST",
      body: JSON.stringify({ action }),
    },
  );
}

export interface D1GlobalG3OddsRelayHistoryResponse {
  ok: boolean;
  source: "OddsRelay";
  key_configured: boolean;
  status: string;
  phase: string;
  archive_from?: string;
  archive_to?: string;
  owner_history_fixtures?: number;
  validation_targets_in_archive?: number;
  holdout_targets_in_archive?: number;
  targets_total?: number;
  targets_with_sport_keys?: number;
  targets_unmapped?: number;
  jobs_total?: number;
  jobs_completed?: number;
  pages_fetched?: number;
  events_seen?: number;
  events_matched?: number;
  unmatched_events?: number;
  ambiguous_events?: number;
  quotes_saved_total?: number;
  complete_bookmaker_triplets?: number;
  targets_with_quotes?: number;
  targets_with_complete_triplets?: number;
  discovery_requests?: number;
  discovery_events_seen?: number;
  discovery_target_links?: number;
  quote_requests?: number;
  priced_requests?: number;
  tokens_spent?: number;
  tokens_remaining?: number | null;
  last_step_at?: string | null;
  last_step_reason?: string | null;
  error?: string;
}

export async function runD1GlobalG3OddsRelayHistoryImport(
  action: "status" | "initialize" | "step" | "advance" = "status",
): Promise<D1GlobalG3OddsRelayHistoryResponse> {
  const endpoint = "/api/d1/scan/global-g3-oddsrelay-history";
  return await d1Request<D1ApiEnvelope & D1GlobalG3OddsRelayHistoryResponse>(
    endpoint,
    {
      method: "POST",
      body: JSON.stringify({ action }),
    },
  );
}

/** Start, resume or inspect the owner-scoped OddsPapi historical G3 import. */
export async function runD1GlobalG3HistoricalOddsImport(
  action: "status" | "initialize" | "step",
): Promise<D1GlobalG3HistoricalOddsImportResponse> {
  return await d1Request<D1ApiEnvelope & D1GlobalG3HistoricalOddsImportResponse>(
    "/api/d1/scan/global-g3-oddspapi-history",
    {
      method: "POST",
      body: JSON.stringify({ action }),
    },
  );
}

export interface D1G3ManualArchiveImportResponse {
  ok: boolean;
  diagnostic_only?: boolean;
  provider_requests_made?: number;
  owner_targets_checked?: number;
  csv_rows_parsed?: number;
  csv_rows_matched?: number;
  unique_matches_linked?: number;
  unmatched_rows?: number;
  ambiguous_rows?: number;
  invalid_timestamp_rows?: number;
  parser_rejected_rows?: number;
  parser_rejected_samples?: Array<{ row_number: number; reason: string }>;
  quotes_inserted?: number;
  quotes_not_inserted_as_already_present?: number;
  provider?: string;
  bookmaker?: string;
  source_url?: string;
  time_kind?: "timestamped" | "closing_before_kickoff";
  note?: string;
  error?: string;
}

export async function importD1GlobalG3ManualArchiveCsv(input: {
  csv: string;
  file_name: string;
  provider: string;
  bookmaker: string;
  source_url: string;
  time_kind: "timestamped" | "closing_before_kickoff";
  source_country?: string;
  source_competition?: string;
  confirmed_closing_semantics: boolean;
}): Promise<D1G3ManualArchiveImportResponse> {
  return await d1Request<D1ApiEnvelope & D1G3ManualArchiveImportResponse>(
    "/api/d1/scan/global-g3-csv-archive-import",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}


export interface D1TableDataPage {
  table: TableName;
  rows: Record<string, unknown>[];
  has_more: boolean;
  next_cursor: string | null;
}

export async function fetchD1TableRows(table: TableName): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  for (let pageNumber = 0; pageNumber < 10_000; pageNumber += 1) {
    const params = new URLSearchParams({ table, limit: "250" });
    if (cursor) params.set("cursor", cursor);
    const page = await d1Request<D1ApiEnvelope & D1TableDataPage>(
      "/api/d1/table-data?" + params.toString(),
    );
    rows.push(...(page.rows ?? []));
    if (!page.has_more) return rows;
    if (!page.next_cursor || page.next_cursor === cursor) {
      throw new Error("Eksport D1 nie zwrócił poprawnego kursora kontynuacji.");
    }
    cursor = page.next_cursor;
  }
  throw new Error("Eksport D1 przekroczył bezpieczny limit stron.");
}

export async function importD1TableRows(
  table: TableName,
  rows: Record<string, unknown>[],
  referencedPredictionIds: readonly string[] = [],
): Promise<number> {
  let inserted = 0;
  const referenced = new Set(referencedPredictionIds);
  for (let offset = 0; offset < rows.length; offset += 50) {
    const chunk = rows.slice(offset, offset + 50);
    const chunkIds = table === "predictions"
      ? chunk.map((row) => String(row["id"] ?? "")).filter((id) => referenced.has(id))
      : [];
    const result = await d1Request<D1ApiEnvelope & { inserted: number; skipped: number }>(
      "/api/d1/table-data",
      {
        method: "POST",
        body: JSON.stringify({
          table,
          rows: chunk,
          ...(chunkIds.length ? { referenced_prediction_ids: chunkIds } : {}),
        }),
      },
    );
    inserted += Number(result.inserted ?? 0);
  }
  return inserted;
}

async function d1Request<T extends D1ApiEnvelope>(
  path: string,
  init: RequestInit = {},
  retryAttempt = 0,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const method = String(init.method ?? "GET").toUpperCase();
  const isReadOnlyRequest = method === "GET" || method === "HEAD";
  const endpoint = path.split("?")[0] ?? path;
  const maxReadRetries = isReadOnlyRequest ? 2 : 0;
  const retryDelayMs = [250, 750] as const;

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch (cause) {
    const errorName = cause instanceof Error ? cause.name : "UNKNOWN_NETWORK_ERROR";
    const errorMessage = cause instanceof Error ? cause.message.slice(0, 120) : "";
    const retryableNetworkFailure = isReadOnlyRequest &&
      (cause instanceof TypeError || errorName === "NetworkError");
    if (retryableNetworkFailure && retryAttempt < maxReadRetries) {
      console.warn("[MONEYBALL D1] Retrying transient read transport failure", {
        endpoint,
        attempt: retryAttempt + 1,
        maxAttempts: maxReadRetries + 1,
      });
      await new Promise(resolve => setTimeout(resolve, retryDelayMs[retryAttempt] ?? 750));
      return d1Request<T>(path, init, retryAttempt + 1);
    }
    console.error("[MONEYBALL D1] Network request failed", {
      endpoint,
      errorName,
      errorMessage,
      attempts: retryAttempt + 1,
    });
    throw new Error(
      "Nie udało się połączyć z serwerem MONEYBALL D1 ("
      + endpoint + "; " + errorName
      + (errorMessage ? ": " + errorMessage : "")
      + "; próby: " + (retryAttempt + 1)
      + "). Sprawdź połączenie i spróbuj ponownie.",
    );
  }

  const cfRay = response.headers.get("cf-ray") ?? response.headers.get("x-request-id") ?? "";
  const contentType = (response.headers.get("content-type") ?? "unknown").slice(0, 100);
  let responseText = "";
  try {
    responseText = await response.text();
  } catch {
    responseText = "";
  }

  let payload: D1ApiEnvelope = {};
  let payloadIsJsonObject = false;
  try {
    const decoded: unknown = JSON.parse(responseText);
    if (decoded && typeof decoded === "object" && !Array.isArray(decoded)) {
      payload = decoded as D1ApiEnvelope;
      payloadIsJsonObject = true;
    }
  } catch {
    // The response body may be an HTML/plain-text Cloudflare or upstream error.
  }

  const retryableReadResponse = isReadOnlyRequest &&
    (response.status === 502 || response.status === 504);
  if (retryableReadResponse && retryAttempt < maxReadRetries) {
    console.warn("[MONEYBALL D1] Retrying transient read response", {
      endpoint,
      status: response.status,
      attempt: retryAttempt + 1,
      maxAttempts: maxReadRetries + 1,
    });
    await new Promise(resolve => setTimeout(resolve, retryDelayMs[retryAttempt] ?? 750));
    return d1Request<T>(path, init, retryAttempt + 1);
  }

  const safeBodyDiagnostic = (): string => {
    if (payloadIsJsonObject) {
      const safeKeys = [
        "statusCode", "statusMessage", "error", "message", "code", "detail",
        "diagnostic_stage", "diagnostic_code", "diagnostic_hint", "request_id",
      ];
      const fields = safeKeys.flatMap(key => {
        const value = payload[key];
        if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") return [];
        const safeValue = String(value).replace(/[\r\n\t]+/g, " ").slice(0, 140);
        return safeValue ? [key + "=" + safeValue] : [];
      });
      return fields.length
        ? fields.join("; ")
        : "json_keys=" + Object.keys(payload).slice(0, 12).join(",");
    }
    const excerpt = responseText
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/(authorization|cookie|set-cookie|x-apisports-key)\s*[:=]\s*[^;\s]+/gi, "$1=[redacted]")
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim()
      .slice(0, 220);
    return excerpt || (responseText ? "non_json_body" : "empty_body");
  };

  if (!response.ok || payload.ok !== true) {
    const error = String(payload.error ?? "");
    const message = typeof payload.message === "string" ? payload.message : "";
    const diagnosticStage = typeof payload["diagnostic_stage"] === "string" ? payload["diagnostic_stage"] : "";
    const diagnosticCode = typeof payload["diagnostic_code"] === "string" ? payload["diagnostic_code"] : "";
    const diagnosticHint = typeof payload["diagnostic_hint"] === "string" ? payload["diagnostic_hint"] : "";
    const requestId = typeof payload["request_id"] === "string" ? payload["request_id"] : "";
    const responseStatusMessage = typeof (payload as Record<string, unknown>)["statusMessage"] === "string"
      ? String((payload as Record<string, unknown>)["statusMessage"]).slice(0, 120)
      : "";
    if (error === "COUPON_PAGE_QUERY_FAILED" && diagnosticStage) {
      const codeSuffix = diagnosticCode ? " (" + diagnosticCode + ")" : "";
      throw new Error("Nie udało się odczytać danych zakładki Kupony. Etap diagnostyczny: " + diagnosticStage + codeSuffix + ".");
    }
    if (response.status === 401 || error === "UNAUTHENTICATED") {
      throw new Error("Sesja D1 nie jest aktywna. Przywróć dostęp do prywatnego panelu.");
    }
    const known: Record<string, string> = {
      PREDICTION_NOT_FOUND_OR_NOT_OWNED: "Nie znaleziono jednej z prognoz na Twoim koncie.",
      MATCH_NOT_FOUND_OR_NOT_OWNED: "Nie znaleziono meczu powiązanego z prognozą.",
      PREDICTION_NOT_ELIGIBLE: "Jedna z prognoz nie spełnia aktualnych zasad zapisu kuponu.",
      EXPECTED_VALUE_TOO_LOW: "Prognoza nie osiąga minimalnej wartości oczekiwanej +3%.",
      MATCH_NOT_ELIGIBLE: "Kupon może zawierać tylko kwalifikujące się mecze dzisiejsze.",
      ODDS_NOT_FRESH_OR_NOT_CONFIRMED: "Brak potwierdzonego kursu przedmeczowego dla dokładnego rynku i selekcji.",
      ODDS_NOT_CURRENT: "Nie znaleziono zgodnej, potwierdzonej obserwacji kursu sprzed rozpoczęcia meczu; żadna cena nie została podmieniona.",
      JACKPOT_ODDS_OUT_OF_RANGE: "Aktualne kursy dają łączny kurs JACKPOT poza zakresem 2,80–3,00.",
      COUPON_STATE_CHANGED: "Status kuponu zmienił się w czasie operacji. Odśwież dane.",
      ONLY_PENDING_COUPONS_CAN_BE_CANCELLED: "Można anulować wyłącznie kupony pozostające w grze.",
      CANCELLED_COUPON_CANNOT_BE_RECONCILED: "Anulowanego kuponu nie można ponownie rozliczyć.",
    };
    const matchId = typeof payload["match_id"] === "string" ? payload["match_id"] : "";
    const predictionId = typeof payload["prediction_id"] === "string" ? payload["prediction_id"] : "";
    const matchReason = typeof payload["match_reason"] === "string" ? payload["match_reason"] : "";
    const diagnostic = [
      error,
      matchId ? "match_id=" + matchId : "",
      predictionId ? "prediction_id=" + predictionId : "",
      matchReason ? "match_reason=" + matchReason : "",
      diagnosticStage ? "diagnostic_stage=" + diagnosticStage : "",
      diagnosticCode ? "diagnostic_code=" + diagnosticCode : "",
      diagnosticHint ? "diagnostic_hint=" + diagnosticHint : "",
      requestId ? "request_id=" + requestId : "",
    ].filter(Boolean).join(" ");
    const statusText = response.statusText ? response.statusText.slice(0, 80) : "";
    // Preserve established structured server errors; attach raw transport details
    // only when the response has no recognized error/message to explain the 503.
    const responseDetails = error || message || known[error] ? "" : [
      "http_status=" + response.status,
      statusText ? "status_text=" + statusText : "",
      "content_type=" + contentType,
      cfRay ? "cf_ray=" + cfRay : "",
      safeBodyDiagnostic(),
    ].filter(Boolean).join("; ");
    const fallback = "Operacja MONEYBALL D1 nie powiodła się (" + (error || response.status) + ") [endpoint=" + endpoint +
      (responseDetails ? "; " + responseDetails : "") + "].";
    throw new Error((message || known[error] || fallback) + (diagnostic ? " [" + diagnostic + "]" : "") +
      (cfRay && !requestId ? " [cf_ray=" + cfRay + "]" : ""));
  }

  return payload as T;
}



export interface D1BankrollPage {
  transactions: BankrollTransaction[];
  coupons: Coupon[];
  balance: number | null;
  currency: string;
}
export interface D1BankrollTransactionInput {
  id?: string;
  transaction_type: TransactionType;
  amount: number;
  occurred_at: string;
  coupon_id: string | null;
  note: string | null;
}
export async function fetchD1Bankroll(): Promise<D1BankrollPage> {
  const response = await d1Request<D1ApiEnvelope & D1BankrollPage>("/api/d1/bankroll");
  const { ok: _ok, transaction_id: _transactionId, ...page } = response;
  return page as D1BankrollPage;
}
export async function saveD1BankrollTransaction(
  transaction: D1BankrollTransactionInput,
): Promise<D1BankrollPage> {
  const response = await d1Request<D1ApiEnvelope & D1BankrollPage>(
    "/api/d1/bankroll/transactions",
    { method: "POST", body: JSON.stringify({ action: "save", ...transaction }) },
  );
  const { ok: _ok, transaction_id: _transactionId, ...page } = response;
  return page as D1BankrollPage;
}
export async function deleteD1BankrollTransaction(id: string): Promise<D1BankrollPage> {
  const response = await d1Request<D1ApiEnvelope & D1BankrollPage>(
    "/api/d1/bankroll/transactions",
    { method: "POST", body: JSON.stringify({ action: "delete", id }) },
  );
  const { ok: _ok, ...page } = response;
  return page as D1BankrollPage;
}

export interface D1ResultsPageCursor {
  kickoff_at: string;
  id: string;
}
export interface D1ResultsPageRow {
  match: Match;
  result: MatchResult | null;
  picks: Prediction[];
}
export interface D1ResultsPageResult {
  rows: D1ResultsPageRow[];
  has_more: boolean;
  next_cursor: D1ResultsPageCursor | null;
  matches_count: number;
  picks_count: number;
  selected_picks: number;
  verified: number;
  needs_result: number;
}
export interface D1ResultsSyncSummary {
  ok: boolean;
  reason?: string;
  due_matches?: number;
  out_of_scope_matches?: number;
  provider_dates_requested?: number;
  public_feed_dates_requested?: number;
  api_football_configured?: boolean;
  api_football_transport?: "direct" | "dedicated_egress" | "not_configured" | "misconfigured";
  api_football_http_status?: number | null;
  api_football_requests?: number;
  api_football_fixtures_received?: number;
  api_football_confirmations?: number;
  api_football_remaining_per_minute?: number | null;
  api_football_remaining_daily?: number | null;
  dual_source_confirmations?: number;
  the_sports_db_queries?: number;
  the_sports_db_fixtures_received?: number;
  the_sports_db_confirmations?: number;
  the_sports_db_enabled?: boolean;
  the_sports_db_disabled_reason?: string | null;
  sportscore_dates_queried?: string[];
  sportscore_widget_queried?: boolean;
  sportscore_widget_fixtures_received?: number;
  sportscore_fixtures_received?: number;
  sportscore_confirmations?: number;
  espn_global_scoreboard_queried?: boolean;
  espn_global_fixtures_received?: number;
  openligadb_leagues_queried?: string[];
  openligadb_fixtures_received?: number;
  openligadb_confirmations?: number;
  openmatchday_competitions_queried?: string[];
  openmatchday_fixtures_received?: number;
  openmatchday_confirmations?: number;
  footynomad_fixture_candidates?: number;
  espn_leagues_queried?: number;
  espn_fixtures_received?: number;
  espn_leagues_requested?: string[];
  espn_fixtures_by_league?: Record<string, number>;
  espn_failed_leagues?: string[];
  unmapped_competitions?: number;
  unmapped_competition_labels?: string[];
  d1_match_candidates_checked?: number;
  ambiguous_d1_match_candidates?: number;
  unconfirmed_reasons?: Record<string, number>;
  verified_results_saved?: number;
  predictions_settled?: number;
  coupons_settled?: number;
  rejected_pending_predictions_ignored?: number;
  unsupported_pending_predictions?: number;
  unsupported_pending_market_selections?: Record<string, number>;
  coupon_leg_snapshot_settlements?: number;
  coupon_reconciliation_sweep_examined?: number;
  coupon_reconciliation_sweep_settled?: number;
  coupon_reconciliation_sweep_errors?: number;
  stored_dual_source_results_reused?: number;
  provider_errors?: string[];
}
export async function fetchD1ResultsPage(args: {
  filter: "all" | "final" | "rejected" | "jackpot";
  search: string;
  cursor: D1ResultsPageCursor | null;
}): Promise<D1ResultsPageResult> {
  const params = new URLSearchParams({ filter: args.filter, search: args.search });
  if (args.cursor) {
    params.set("before_kickoff", args.cursor.kickoff_at);
    params.set("before_id", args.cursor.id);
  }
  const response = await d1Request<D1ApiEnvelope & D1ResultsPageResult>(
    "/api/d1/results-page?" + params.toString(),
  );
  const { ok: _ok, ...page } = response;
  return page as D1ResultsPageResult;
}
export async function runD1ResultsSync(): Promise<{
  run_id: string | null;
  status: "success" | "partial" | "blocked" | "running";
  retry_after_ms?: number;
  scheduled_at?: string | null;
  summary: D1ResultsSyncSummary;
}> {
  const response = await d1Request<D1ApiEnvelope & {
    run_id: string | null;
    status: "success" | "partial" | "blocked" | "running";
    retry_after_ms?: number;
    scheduled_at?: string | null;
    summary: D1ResultsSyncSummary;
  }>("/api/d1/results/sync", { method: "POST", body: JSON.stringify({}) });
  const { ok: _ok, ...result } = response;
  return result;
}

export interface D1EuropeanArchiveStatus {
  ok: boolean;
  range_start: number;
  range_end: number;
  catalog: Array<{
    season: number;
    status: string;
    next_page: number;
    pages_total: number;
    leagues_seen: number;
    leagues_imported: number;
    last_synced_at: string | null;
    last_error_code: string | null;
    last_error_detail: string | null;
    next_attempt_at: string | null;
  }>;
  seasons: Array<{
    season: number;
    archive_source: "API-Football" | "OpenFootball";
    league_seasons: number;
    complete: number;
    standings_complete: number;
    catalog_pending: number;
    catalog_errors: number;
    catalog_complete: number;
    pending: number;
    errors: number;
    unsupported: number;
    fixtures_count: number;
    last_synced_at: string | null;
  }>;
  errors: Array<{
    season: number;
    archive_source: "API-Football" | "OpenFootball";
    league_id: number;
    league_name: string;
    country: string;
    status: string;
    last_error_code: string | null;
    last_error_detail: string | null;
    next_attempt_at: string | null;
    standings_status: string;
    standings_last_error_code: string | null;
    standings_last_error_detail: string | null;
    standings_next_attempt_at: string | null;
  }>;
  totals: {
    league_seasons: number;
    complete: number;
    standings_complete: number;
    pending: number;
    errors: number;
    unsupported: number;
    fixtures_count: number;
    standings_count: number;
    results_count: number;
    last_saved_at: string | null;
    xg_eligible_fixtures: number;
    xg_checked_fixtures: number;
    xg_available: number;
    xg_partial: number;
    xg_no_data: number;
    xg_errors: number;
    xg_remaining: number;
    xg_coverage_percent: number | null;
    xg_last_checked_at: string | null;
  };
}

export interface D1EuropeanArchiveStartResult {
  ok: boolean;
  range_start: number;
  range_end: number;
  queued_catalogs: number;
  pending_league_seasons: number;
  message: string;
}

export interface D1EuropeanArchiveBacktestMetrics {
  predictions: number;
  coverage_percent: number;
  accuracy_percent: number | null;
  brier_score: number | null;
  log_loss: number | null;
  calibration_error: number | null;
}

export interface D1CouponSelectionMetric {
  eligible_picks: number;
  wins: number;
  hit_rate_percent: number | null;
  coverage_percent: number;
  mean_probability_percent: number | null;
  brier_score: number | null;
  calibration_gap_percentage_points: number | null;
}

export interface D1CouponSelectionMetrics {
  overall: D1CouponSelectionMetric;
  markets: {
    "1X2": D1CouponSelectionMetric;
    "DOUBLE_CHANCE": D1CouponSelectionMetric;
    "GOALS": D1CouponSelectionMetric;
  };
}

export interface D1CouponModelEnhancementCandidate {
  model_id: string;
  label: string;
  options: Record<string, number>;
  paired_fixtures: number;
  baseline_metrics: D1CouponSelectionMetrics;
  metrics: D1CouponSelectionMetrics;
  overall_hit_rate_change_percentage_points: number | null;
  overall_brier_improvement: number | null;
  overall_coverage_change_percentage_points: number | null;
  validation_paired_fixtures: number;
  validation_baseline_metrics: D1CouponSelectionMetrics;
  validation_metrics: D1CouponSelectionMetrics;
  validation_hit_rate_change_percentage_points: number | null;
  validation_brier_improvement: number | null;
  holdout_paired_fixtures: number;
  holdout_baseline_metrics: D1CouponSelectionMetrics;
  holdout_metrics: D1CouponSelectionMetrics;
  holdout_hit_rate_change_percentage_points: number | null;
  holdout_brier_improvement: number | null;
}

export interface D1CouponPackageMetrics {
  packages: number;
  wins: number;
  hit_rate_percent: number | null;
  mean_predicted_combined_probability_percent: number | null;
  brier_score: number | null;
}

export interface D1CouponPackageComparisonBlock {
  paired_packages: number;
  baseline: D1CouponPackageMetrics;
  league_diversified: D1CouponPackageMetrics;
  hit_rate_change_percentage_points: number | null;
  brier_improvement: number | null;
}

export interface D1CouponPackageThresholdSweepItem {
  threshold_probability_percent: number;
  eligible_days: number;
  days_with_nine_eligible_picks: number;
  development: D1CouponPackageMetrics;
  validation: D1CouponPackageMetrics;
  holdout: D1CouponPackageMetrics;
}

export interface D1CouponPackageStrategyComparisonBlock {
  paired_packages: number;
  baseline: D1CouponPackageMetrics;
  candidate: D1CouponPackageMetrics;
  hit_rate_change_percentage_points: number | null;
  brier_improvement: number | null;
}

export interface D1CouponPackageSoftDiversificationSweep {
  candidates: Array<{
    max_probability_drop_percentage_points: number;
    development: D1CouponPackageStrategyComparisonBlock;
  }>;
  selected_max_probability_drop_percentage_points: number | null;
  selected_development: D1CouponPackageStrategyComparisonBlock | null;
  validation: D1CouponPackageStrategyComparisonBlock | null;
  holdout: D1CouponPackageStrategyComparisonBlock | null;
  promotion_gate_passed: boolean;
  promotion_gate_reason: string;
}

export interface D1CouponPackageBacktest {
  threshold_probability_percent: number;
  eligible_days: number;
  days_with_nine_eligible_picks: number;
  development: D1CouponPackageComparisonBlock;
  validation: D1CouponPackageComparisonBlock;
  holdout: D1CouponPackageComparisonBlock;
  soft_diversification_sweep: D1CouponPackageSoftDiversificationSweep;
  league_diversified_promotion_gate_passed: boolean;
  promotion_gate_reason: string;
  methodology: string;
  limitations: string;
}

export interface D1CouponModelEnhancementComparison {
  baseline_model_id: string;
  baseline_label: string;
  paired_fixtures: number;
  baseline: D1CouponSelectionMetrics;
  candidates: D1CouponModelEnhancementCandidate[];
  methodology: string;
  xg_eligible_targets: number;
}

export interface D1EuropeanArchiveBacktestResult {
  status: "completed" | "insufficient_data";
  generated_at: string;
  window_days: number;
  window_start_date: string;
  history_start_date: string;
  history_lookback_days: number;
  archive_fixtures_available: number;
  archive_results_available: number;
  target_fixtures: number;
  targets_with_archive_history: number;
  archive_history_links: number;
  archive_history_matches_used: number;
  baseline: D1EuropeanArchiveBacktestMetrics;
  with_archive: D1EuropeanArchiveBacktestMetrics;
  paired: {
    fixtures: number;
    baseline: D1EuropeanArchiveBacktestMetrics;
    with_archive: D1EuropeanArchiveBacktestMetrics;
    accuracy_change_percentage_points: number | null;
    brier_improvement: number | null;
    log_loss_improvement: number | null;
    calibration_error_improvement: number | null;
  };
  reliability: "small_sample" | "moderate_sample" | "large_sample";
  baseline_mode: "owner_verified" | "synthetic_limited_archive";
  owner_history_predictions_available: number;
  owner_history_minimum_predictions_required: number;
  history_read_strategy?: "indexed_candidates" | "per_fixture_batched_fallback";
  history_read_fallback_batches?: number;
  history_depth_comparison?: {
    target_fixtures: number;
    paired_fixtures: number;
    history_10: D1EuropeanArchiveBacktestMetrics;
    history_80: D1EuropeanArchiveBacktestMetrics;
    archive_matches_used_10: number;
    archive_matches_used_80: number;
    accuracy_change_percentage_points: number | null;
    brier_improvement: number | null;
    log_loss_improvement: number | null;
    calibration_error_improvement: number | null;
    reliability: "small_sample" | "moderate_sample" | "large_sample";
    methodology: string;
    recency_weighting_comparison?: {
      baseline_equal_weighted_80: D1EuropeanArchiveBacktestMetrics;
      paired_fixtures: number;
      venue_shrinkage_matches: number;
      candidates: Array<{
        half_life_days: number;
        paired_fixtures: number;
        metrics: D1EuropeanArchiveBacktestMetrics;
        accuracy_change_percentage_points: number | null;
        brier_improvement: number | null;
        log_loss_improvement: number | null;
        calibration_error_improvement: number | null;
      }>;
      methodology: string;
    };
    dixon_coles_comparison?: {
      baseline_independent_poisson_80: D1EuropeanArchiveBacktestMetrics;
      paired_fixtures: number;
      candidates: Array<{
        rho: number;
        paired_fixtures: number;
        metrics: D1EuropeanArchiveBacktestMetrics;
        accuracy_change_percentage_points: number | null;
        brier_improvement: number | null;
        log_loss_improvement: number | null;
        calibration_error_improvement: number | null;
      }>;
      methodology: string;
    };
    coupon_model_enhancement_comparison?: D1CouponModelEnhancementComparison;
    coupon_package_comparison?: D1CouponPackageBacktest;
    coupon_package_threshold_sweep?: D1CouponPackageThresholdSweepItem[];
    coupon_selection_comparison?: {
      threshold_probability_percent: number;
      paired_fixtures: number;
      baseline: D1CouponSelectionMetrics;
      candidates: Array<{
        half_life_days: number;
        paired_fixtures: number;
        metrics: D1CouponSelectionMetrics;
        overall_hit_rate_change_percentage_points: number | null;
        overall_brier_improvement: number | null;
        overall_coverage_change_percentage_points: number | null;
      }>;
      methodology: string;
      limitations: string;
    };
  };
  notes: string[];
}

export async function fetchD1EuropeanArchiveStatus(): Promise<D1EuropeanArchiveStatus> {
  const result = await d1Request<D1ApiEnvelope & D1EuropeanArchiveStatus>(
    "/api/d1/european-archive/status",
  );
  return result;
}

export async function startD1EuropeanArchive(retryFailed = false): Promise<D1EuropeanArchiveStartResult> {
  return await d1Request<D1ApiEnvelope & D1EuropeanArchiveStartResult>(
    "/api/d1/european-archive/start",
    { method: "POST", body: JSON.stringify({ from_season: 2024, retry_failed: retryFailed }) },
  );
}

export async function runD1EuropeanArchiveBacktest(): Promise<D1EuropeanArchiveBacktestResult> {
  return await d1Request<D1ApiEnvelope & D1EuropeanArchiveBacktestResult>(
    "/api/d1/backtest/european-archive",
    { method: "POST", body: JSON.stringify({}) },
  );
}

export async function fetchD1CouponPageData(
  targetDate?: string,
  historyDate?: string,
  historyFrom?: string,
): Promise<CouponPageData> {
  const endpoint = targetDate
    ? (() => {
        const params = new URLSearchParams({ date: targetDate, view: "page" });
        if (historyDate) params.set("history_date", historyDate);
        if (historyFrom) params.set("history_from", historyFrom);
        return "/api/d1/coupon-generator-context?" + params.toString();
      })()
    : "/api/d1/coupon-page-data";
  const result = await d1Request<D1ApiEnvelope & { data: CouponPageData }>(endpoint);
  return result.data;
}

export type D1CouponGeneratorContext = CouponPageData;

export async function fetchD1CouponGeneratorContext(
  date: string,
): Promise<D1CouponGeneratorContext> {
  const matches = new Map<string, D1CouponGeneratorContext["matches"][number]>();
  const predictions = new Map<string, D1CouponGeneratorContext["predictions"][number]>();
  let coupons: D1CouponGeneratorContext["coupons"] = [];
  let legs: D1CouponGeneratorContext["legs"] = [];
  let results: D1CouponGeneratorContext["results"] = [];
  let matchOffset = 0;
  let pageCount = 0;

  // Fetch one small Worker response at a time. This keeps the 128 MB Worker
  // heap bounded while still returning the complete candidate set to browser
  // memory, where the existing ranking/calibration pipeline runs unchanged.
  while (true) {
    const params = new URLSearchParams({ date, match_offset: String(matchOffset) });
    const result = await d1Request<D1ApiEnvelope & {
      data: D1CouponGeneratorContext;
      has_more_matches?: boolean;
      next_match_offset?: number | null;
    }>("/api/d1/coupon-generator-context?" + params.toString());

    for (const match of result.data.matches ?? []) matches.set(match.id, match);
    for (const prediction of result.data.predictions ?? []) predictions.set(prediction.id, prediction);
    if (matchOffset === 0) {
      coupons = result.data.coupons ?? [];
      legs = result.data.legs ?? [];
      results = result.data.results ?? [];
    }

    pageCount += 1;
    if (result.has_more_matches !== true) break;
    const nextOffset = Number(result.next_match_offset);
    if (!Number.isSafeInteger(nextOffset) || nextOffset <= matchOffset ||
        nextOffset > 500 || pageCount > 25) {
      throw new Error("COUPON_GENERATOR_CONTEXT_INVALID_PAGE_CURSOR");
    }
    matchOffset = nextOffset;
  }

  return {
    matches: [...matches.values()],
    predictions: [...predictions.values()],
    coupons,
    legs,
    results,
  };
}

export interface D1CouponBatchVerification {
  coupons: Array<{
    id: string;
    source_class?: string | null;
    stake?: number | null;
    combined_odds?: number | null;
    potential_return?: number | null;
  }>;
  legs: Array<{
    coupon_id: string;
    prediction_id: string;
    odds: number | null;
  }>;
}

export async function fetchD1CouponBatchVerification(
  couponIds: string[],
): Promise<D1CouponBatchVerification> {
  const uniqueIds = [...new Set(couponIds.filter(Boolean))];
  if (!uniqueIds.length) return { coupons: [], legs: [] };
  if (uniqueIds.length > 20) {
    throw new Error("COUPON_BATCH_VERIFICATION_LIMIT_EXCEEDED");
  }
  const params = new URLSearchParams({ ids: uniqueIds.join(",") });
  const result = await d1Request<D1ApiEnvelope & D1CouponBatchVerification>(
    "/api/d1/coupon-batch-verification?" + params.toString(),
  );
  return {
    coupons: result.coupons ?? [],
    legs: result.legs ?? [],
  };
}

export interface D1EuropeanCouponEvidenceRefreshResult {
  scan_run_id: string;
  matches_checked: number;
  predictions_checked: number;
  predictions_refreshed: number;
  predictions_created: number;
  predictions_linked_to_coupons_skipped: number;
  history_ready_matches: number;
  history_blocked_matches: number;
  retry_quotes_available: number;
  current_provider_quotes: number;
  updated_at: string;
}

export async function refreshD1EuropeanCouponEvidence(
  scanRunId: string,
): Promise<D1EuropeanCouponEvidenceRefreshResult> {
  return await d1Request<D1ApiEnvelope & D1EuropeanCouponEvidenceRefreshResult>(
    "/api/d1/coupon-evidence/refresh",
    { method: "POST", body: JSON.stringify({ scan_run_id: scanRunId }) },
  );
}

export async function fetchD1CouponMarketCalibrationProfiles(
  scope: "europe" | "global" = "europe",
): Promise<CouponMarketCalibrationProfile[]> {
  const params = new URLSearchParams({ scope });
  const result = await d1Request<D1ApiEnvelope & {
    scope: "europe" | "global";
    profiles: CouponMarketCalibrationProfile[];
    minimum_sample_size: number;
    history_window_days: number;
  }>("/api/d1/coupon-calibration?" + params.toString());
  return result.profiles;
}

export async function fetchD1EuropeanCouponBacktest(): Promise<{
  generated_at: string;
  history_window_days: number;
  european_matches: number;
  quote_qualified_rows: number;
  result: ChronologicalCouponBacktestResult;
}> {
  const result = await d1Request<D1ApiEnvelope & {
    generated_at: string;
    history_window_days: number;
    european_matches: number;
    quote_qualified_rows: number;
    result: ChronologicalCouponBacktestResult;
  }>("/api/d1/europe-coupon-backtest");
  return {
    generated_at: result.generated_at,
    history_window_days: result.history_window_days,
    european_matches: result.european_matches,
    quote_qualified_rows: result.quote_qualified_rows,
    result: result.result,
  };
}

export async function fetchD1EuropeanOddsAudit(date: string): Promise<{
  date: string;
  observations: CouponOddsObservation[];
  observation_count: number;
}> {
  const params = new URLSearchParams({ date, limit: "3000" });
  const result = await d1Request<D1ApiEnvelope & {
    date: string;
    observations: CouponOddsObservation[];
    observation_count: number;
  }>("/api/d1/market-odds-audit?" + params.toString());
  return {
    date: result.date,
    observations: result.observations ?? [],
    observation_count: result.observation_count ?? result.observations?.length ?? 0,
  };
}

export async function fetchD1LatestScanRun(
 date?: string,
 scope?: "europe"|"europe_tomorrow"|"global",
): Promise<ScanRun | null> {
  const params=new URLSearchParams();
  if(date)params.set("date",date);
  if(scope)params.set("scope",scope);
  const query=params.toString();
  const path=query?"/api/d1/scan/latest?"+query:"/api/d1/scan/latest";
  const result = await d1Request<D1ApiEnvelope & { scan: ScanRun | null }>(path);
  return result.scan;
}

export async function getD1Session(): Promise<{ id: string; email: string } | null> {
  try {
    const result = await d1Request<D1ApiEnvelope & { user: { id: string; email: string } }>(
      "/api/d1/auth/me",
    );
    return result.user;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Sesja D1 nie jest aktywna")) return null;
    throw error;
  }
}

export type D1CouponProposalType = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA";

export interface D1CouponProposalInput {
  proposalType: D1CouponProposalType;
  predictionIds: string[];
}

export interface D1CouponProposalWriteResult {
  targetDate: string;
  proposalGroupsSaved: number;
  proposalLegsSaved: number;
  status: "WAITING_FOR_ODDS";
}

export async function saveD1CouponProposals(
  proposals: D1CouponProposalInput[],
  targetDate: string,
  scanRunId?: string | null,
): Promise<D1CouponProposalWriteResult> {
  if (!proposals.length) {
    return { targetDate, proposalGroupsSaved: 0, proposalLegsSaved: 0, status: "WAITING_FOR_ODDS" };
  }
  const result = await d1Request<D1ApiEnvelope & {
    target_date: string;
    proposal_groups_saved: number;
    proposal_legs_saved: number;
    status: "WAITING_FOR_ODDS";
  }>("/api/d1/coupon-proposals", {
    method: "POST",
    body: JSON.stringify({
      target_date: targetDate,
      scan_run_id: scanRunId ?? null,
      proposals: proposals.map(proposal => ({
        proposal_type: proposal.proposalType,
        prediction_ids: proposal.predictionIds,
      })),
    }),
  });
  return {
    targetDate: result.target_date,
    proposalGroupsSaved: Number(result.proposal_groups_saved ?? 0),
    proposalLegsSaved: Number(result.proposal_legs_saved ?? 0),
    status: result.status,
  };
}

export async function createD1CouponBatch(
  batches: Prediction[][],
  options: D1CouponWriteOptions,
): Promise<D1CouponWriteResult> {
  if (!batches.length) throw new Error("Brak kuponów do zapisania.");
  if (options.couponType === "TADZIA" && batches.length !== 1) {
    throw new Error("Kupony Tadzia pozwalają zapisać maksymalnie jeden kupon dziennie.");
  }
  if (options.outcomeOnly
    ? options.scanScope !== "europe" || options.stake !== 0
    : options.stake !== 5) {
    throw new Error(options.outcomeOnly
      ? "Kupon statystyczny EUROPA nie może mieć stawki."
      : "Stała stawka MONEYBALL wynosi dokładnie 5,00 €.");
  }
  const isMarkedPartialMega = options.couponType === "MEGA" &&
    options.targetLegs === 1 &&
    String(options.notes ?? "").startsWith("MEGA_PARTIAL_SINGLE_V1");
  if ((options.targetLegs === 1 && options.couponType !== "MAIN" && !isMarkedPartialMega) ||
      (options.targetLegs === 3 && options.couponType !== "MEGA" && options.couponType !== "JACKPOT" && options.couponType !== "TADZIA")) {
    throw new Error("Typ kuponu nie pasuje do liczby zdarzeń.");
  }

  const result = await d1Request<D1ApiEnvelope & {
    coupon_ids: string[];
    created: number;
    idempotent_replay: boolean;
  }>("/api/d1/coupons", {
    method: "POST",
    body: JSON.stringify({
      request_id: options.requestId,
      coupons: batches.map((coupon) => coupon.map((prediction) => prediction.id)),
      options: {
        namePrefix: options.namePrefix,
        nameStartNumber: options.nameStartNumber ?? 1,
        couponType: options.couponType,
        scanRunId: options.scanRunId ?? null,
        stake: options.outcomeOnly ? 0 : 5,
        notes: options.notes ?? null,
        targetLegs: options.targetLegs,
        scanScope: options.scanScope ?? "europe",
        ...(options.targetDate ? { targetDate: options.targetDate } : {}),
        ...(options.bootstrapG6 ? { bootstrapG6: true } : {}),
        ...(options.outcomeOnly ? { outcomeOnly: true } : {}),
      },
    }),
  });
  return {
    couponIds: result.coupon_ids,
    created: result.created,
    idempotentReplay: result.idempotent_replay,
  };
}

export async function cancelD1Coupon(couponId: string): Promise<D1CouponCancelResult> {
  const result = await d1Request<D1ApiEnvelope & {
    coupon_id: string;
    status: "cancelled";
    refund: number;
    balance: number | null;
    idempotent_replay: boolean;
  }>("/api/d1/coupons/cancel", {
    method: "POST",
    body: JSON.stringify({ coupon_id: couponId }),
  });
  return {
    couponId: result.coupon_id,
    status: result.status,
    refund: Number(result.refund ?? 0),
    balance: result.balance == null ? null : Number(result.balance),
    idempotentReplay: result.idempotent_replay === true,
  };
}

export async function cleanD1CouponHistory(): Promise<D1CouponHistoryCleanupResult> {
  return await d1Request<D1ApiEnvelope & D1CouponHistoryCleanupResult>("/api/d1/coupons/cleanup", {
    method: "POST",
    body: JSON.stringify({ confirmation: "CLEAR_COUPON_HISTORY_FROM_2026_12_17" }),
  });
}

export async function cleanD1JackpotHistory(): Promise<D1JackpotHistoryCleanupResult> {
  return await d1Request<D1ApiEnvelope & D1JackpotHistoryCleanupResult>("/api/d1/coupons/jackpot-cleanup", {
    method: "POST",
    body: JSON.stringify({ confirmation: "DELETE_JACKPOT_HISTORY_AND_RESET_PRIME" }),
  });
}


export async function reconcileD1Coupon(couponId: string): Promise<D1CouponReconcileResult> {
  const result = await d1Request<D1ApiEnvelope & {
    coupon_id: string;
    status: "pending" | "won" | "lost" | "void";
    legs: number;
    pending_legs: number;
    odds: number | null;
    potential_return: number | null;
    payout: number | null;
    balance: number | null;
    official_finance: boolean;
  }>("/api/d1/coupons/reconcile", {
    method: "POST",
    body: JSON.stringify({ coupon_id: couponId }),
  });
  return {
    couponId: result.coupon_id,
    status: result.status,
    legs: result.legs,
    pendingLegs: result.pending_legs,
    odds: result.odds == null ? null : Number(result.odds),
    potentialReturn: result.potential_return == null ? null : Number(result.potential_return),
    payout: result.payout == null ? null : Number(result.payout),
    balance: result.balance == null ? null : Number(result.balance),
    officialFinance: result.official_finance === true,
  };
}


export interface D1MatchPageMatch extends Record<string,unknown> {
 result_home_score?:number|null;
 result_away_score?:number|null;
 result_verified?:number|null;
 result_source?:string|null;
 result_finished_at?:string|null;
}
export interface D1MatchPage {
 date:string;
 matches:D1MatchPageMatch[];
 predictions:Array<Record<string,unknown>>;
 api_football_forecasts?:Array<Record<string,unknown>>;
 latest_scan:Record<string,unknown>|null;
 api_football_configured:boolean;
 core_fallback?:boolean;
 note?:string;
}
export interface D1ScanImportResult {
  scan_id: string;
  new_matches: number;
  reused_matches: number;
  new_predictions: number;
  source: "Cloudflare D1";
}

export async function importD1Scan(
  parsed: import("./scan-import").ParsedScan,
  source: string,
): Promise<{ newMatches: number; reusedMatches: number; predictions: number }> {
  if (parsed.errors.length) throw new Error("Popraw błędy w pliku przed importem.");
  const cleanSource = source.trim();
  if (!cleanSource) throw new Error("Podaj źródło skanu.");
  const result = await d1Request<D1ApiEnvelope & D1ScanImportResult>(
    "/api/d1/scan/import",
    {
      method: "POST",
      body: JSON.stringify({
        source: cleanSource,
        matches: parsed.matches,
        predictions: parsed.predictions,
      }),
    },
  );
  return {
    newMatches: Number(result.new_matches ?? 0),
    reusedMatches: Number(result.reused_matches ?? 0),
    predictions: Number(result.new_predictions ?? 0),
  };
}

export interface D1ScanResult {
 scan_id:string;date:string;matches_found:number;predictions_created:number;approved:number;rejected:number;
 scan_scope?:"europe"|"global"|"europe_tomorrow";global_analysis_only?:boolean;tomorrow_analysis_only?:boolean;
 global_analysis_markets?:number;
 global_analysis_markets_without_fresh_quotes?:number;
 global_analysis_markets_raw_ev_at_least_3pct?:number;
 global_analysis_markets_raw_ev_below_3pct?:number;
 global_analysis_forecasts_created?:number;
 global_analysis_forecasts_updated?:number;
 global_analysis_fixtures_analyzed?:number;
 global_analysis_fixtures_not_pre_match?:number;
 global_analysis_fixtures_with_history?:number;
 global_analysis_fixtures_without_history?:number;
 global_analysis_country_history_coverage?:Array<{
  country:string;fixtures:number;fixtures_with_history:number;fixtures_without_history:number;
 }>;
 fresh_bookmaker_quotes?:number;fresh_belgian_quotes:number|null;api_football_odds_imported:number;api_football_status:string;
 odds_provider?:"OddsPapi";
 odds_provider_key_configured?:boolean;
 odds_provider_status?:"imported"|"no_quotes"|"no_key"|"provider_error"|"not_configured";
 odds_provider_quotes_imported?:number;
 odds_selection_policy?:"LATEST_CONFIRMED_PREMATCH_ACROSS_BOOKMAKERS"|"LATEST_CONFIRMED_PREMATCH_THEN_EV_GATE"|"PREFERRED_BOOKMAKER_THEN_EV_QUALIFIED_FALLBACK"|"GLOBAL_BETA_NO_ODDS";
 selected_odds_by_bookmaker?:Record<string,number>;
 selected_odds_by_bookmaker_tier?:{bwin:number;belgian_alternatives:number;other_fallback:number};
 market_rejection_breakdown?:{MODEL_NOT_CALCULATED:number;INSUFFICIENT_HISTORY:number;PROBABILITY_BELOW_THRESHOLD:number;NO_FRESH_QUOTE:number;EV_BELOW_THRESHOLD:number};
 odds_provider_diagnostic?:{code:string;message:string}|null;
 odds_provider_import_diagnostics?:{
  status:"imported"|"no_quotes"|"no_key"|"provider_error";
  requests:number;tournaments_checked:number;provider_fixtures:number;matched_fixtures:number;
  fixtures_queried:number;fixtures_with_quotes:number;quotes_saved:number;
  older_price_change_timestamps:number;missing_timestamps:number;bookmakers_available:number;
  bookmakers_with_quotes:number;bookmaker_names:string[];quota_skipped_fixtures:number;error?:string;
 }|null;
 api_football_transport?:"browser"|"worker";
 api_football_fixture_source?:"API-Football"|"FootyNomad"|"API-Football + FootyNomad"|"API-Football Global Beta";
 footynomad_fixture_candidates?:number;
 footynomad_fixtures_added?:number;
 footynomad_fixtures_duplicates?:number;
 footynomad_fixture_error?:{message:string}|null;
 daily_feed_fixture_candidates?:number;
 daily_feed_fixtures_added?:number;
 daily_feed_fixtures_duplicates?:number;
 daily_feed_fixture_error?:{message:string}|null;
 persisted_fixture_candidates?:number;
 persisted_fixtures_added?:number;
 persisted_fixtures_duplicates?:number;
 api_football_fixtures_total?:number;
 api_football_fixtures_eligible?:number;
 api_football_filter_diagnostics?:{reasons:Record<string,number>;samples:Array<{country:string;competition:string;type:string;home:string;away:string;league_id:string;season:number|null;reason:string}>;catalog_seasons:number[];catalog_cache_hits:number;stale_catalog_seasons:number[];catalog_pages_fetched:number;catalog_pages_total:number}|null;
 api_football_odds_pages_fetched?:number;
 api_football_odds_pages_total?:number;
 api_football_odds_fixture_probes?:{
  candidates:number;attempted:number;returned:number;empty:number;bookmaker_rows:number;
  pages_fetched:number;pages_total:number;skipped_cooldown:number;skipped_quota:number;
  deferred_for_pagination:number;error?:{code:string;message:string;http_status:number|null};
 }|null;
 api_football_odds_complete?:boolean;
 locked_predictions_reused?:number;
 deferred_unpriced_predictions?:number;
 refreshed_unpriced_predictions?:number;
 refreshed_locked_rejections?:number;
 model_markets_evaluated?:number;
 model_markets_with_quotes?:number;
 fixture_coverage?:{
  discovered?:number;analyzed:number;not_pre_match?:number;with_model_picks:number;without_verified_history:number;with_fresh_quotes:number;without_fresh_quotes:number;
  without_history_samples?:Array<{country?:string;competition?:string;home:string;away:string;home_history_matches:number;away_history_matches:number;coverage:number}>;
  without_quote_samples?:Array<{home:string;away:string;competition:string}>;
  european_coupon_history_gate?:{
   minimum_matches_per_team:number;minimum_coverage_percent:number;fixtures_ready:number;fixtures_blocked:number;
   blocked_samples:Array<{country:string;competition:string;home:string;away:string;home_history_matches:number;away_history_matches:number;coverage:number}>;
  };
  european_elo_shadow?:{
   model_id:string;mode:"SHADOW_ONLY";blend_weight:number;fixtures_ready:number;fixtures_unavailable:number;
   league_context_status:string;league_ids_queried:number;league_history_rows_loaded:number;
   max_fixtures_per_league:number;max_leagues_per_scan:number;read_error:string|null;
   unavailable_samples:Array<{country:string;competition:string;home:string;away:string;reason:string;home_history_matches:number;away_history_matches:number}>;
  };
 };
 api_football_diagnostic?:{code:string;message:string;http_status:number|null}|null;
 api_football_prediction_stats?:{
  upcoming_fixtures_considered:number;forecasts_available:number;no_data:number;
  requests_made:number;cache_hits:number;fixtures_pending:number;complete:boolean;
  error:{code:string;message:string}|null;
 }|null;
 api_football_prediction_snapshots_saved?:number;
 api_football_account?:{plan:string|null;subscription_active:boolean|null;requests_current:number|null;requests_limit_day:number|null;requests_remaining:number|null;requests_per_minute_remaining:number|null}|null;
 api_football_account_error?:{code:string;message:string;http_status:number|null}|null;
 api_football_bookmaker_queries?:Array<{
  id:number|null;name:string;status:"returned"|"empty"|"error"|"not_in_catalog"|"skipped_quota";
  fixtures:number;pages_fetched:number;pages_total:number;
  error?:{code:string;message:string;http_status:number|null};
 }>;
 api_football_odds_coverage?:{
  covered:number;not_covered:number;unknown:number;
  leagues:Array<{league_id:string;name:string;country:string;season:number|null;odds_available:boolean|null}>;
 };
 api_football_import_diagnostics?:{
  imported:number;pages_fetched:number;pages_total:number;pagination_complete:boolean;provider_fixtures:number;matched_fixtures:number;matched_by_fixture_id:number;
  team_names_matched:number;started_or_finished_fixtures:number;time_mismatch_fixtures:number;scope_mismatch_fixtures:number;
  unmatched_samples:string[];bookmakers_with_quotes:number;mapped_quotes:number;
  odds_rows_with_bookmakers:number;odds_rows_without_bookmakers:number;
  stale_odds_updates:number;missing_odds_updates:number;future_odds_updates:number;
  observed_bookmakers:string[];accepted_bookmakers:string[];
  available_bookmakers:Array<{id:number;name:string}>;
  bookmaker_catalog_names:string[];bookmaker_catalog_total:number;bookmaker_catalog_status:string;
  bookmaker_catalog_error:{code:string;message:string;http_status:number|null}|null;
 }|null;
 archive_history?:{countries_queried:number;search_terms:number;fixtures_read:number;fixtures_added:number;duplicates_ignored:number;history_matches_used:number;history_start_date:string;max_matches_per_team:number;degraded_reason?:"D1_RESOURCE_LIMIT"|null};
 staged_payload_reused?:boolean;
  history_source?:string;
  stake_per_coupon:number;
 history_sync?:{
  teams_total:number;teams_requested:number;requests_made?:number;teams_pending:number;fixtures_received:number;cached_teams:number;
  teams_with_minimum_history?:number;teams_with_short_history?:number;
  short_history_samples?:Array<{team_id:string;team:string;country:string;competition:string;matches:number;next_season:number|null}>;
  history_ready?:boolean;
  results_saved:number;fixtures_skipped?:number;
  persistence_warnings?:Array<{external_fixture_id:string;stage:"MATCHES"|"RESULTS";code:string;statement_offset?:number;detail?:string}>;
  complete:boolean;skipped_reason:string|null;error:{code:string;message:string}|null;
  daily_quota_remaining?:number|null;minute_quota_remaining?:number|null;
 };
}
export interface D1HistoryCursor {
  created_at: string;
  id: string;
}
export interface D1HistoryResult {
  predictions: Array<Record<string, unknown>>;
  next_cursor: D1HistoryCursor | null;
}
export interface D1MarketSelectionCalibration {
 market:string;selection:string;sample:number;wins:number;losses:number;hit_rate_percent:number;
 mean_probability_percent:number;brier_score:number;log_loss:number;sample_warning:boolean;
 bins:Array<{label:string;lower_percent:number;upper_percent:number;sample:number;mean_probability_percent:number;observed_hit_rate_percent:number;calibration_gap_percentage_points:number}>;
}
export interface D1ForecastQualityMetrics {
 accuracy_percent:number;brier_score:number;log_loss:number;mean_top_probability_percent:number;
 top_probability_hit_rate_percent:number;top_probability_calibration_gap_percentage_points:number;
}
export interface D1MarketConsensusSettlementGroup {
 market:string;selection:string;sample:number;wins:number;hit_rate_percent:number;
 mean_model_probability_percent:number;mean_market_probability_percent:number;
 model_brier_score:number;market_brier_score:number;model_brier_improvement_vs_market:number;
 sample_warning:boolean;
}
export interface D1MarketConsensusSettlementComparison {
 sample:number;minimum_sample_size:number;groups:D1MarketConsensusSettlementGroup[];
}
export interface D1ChronologicalMarketConsensusMetrics {
 sample:number;wins:number;losses:number;hit_rate_percent:number|null;
 mean_probability_percent:number|null;brier_score:number|null;log_loss:number|null;
}
export interface D1ChronologicalMarketConsensusBlock {
 fixtures:number;
 moneyball:D1ChronologicalMarketConsensusMetrics;
 bookmaker_market:D1ChronologicalMarketConsensusMetrics;
 market_minus_model_brier:number|null;
 market_minus_model_log_loss:number|null;
}
export interface D1ChronologicalMarketConsensusReport {
 status:"insufficient_sample"|"reviewable";
 fixtures:number;
 minimum_validation_holdout_fixtures:number;
 development:D1ChronologicalMarketConsensusBlock;
 validation:D1ChronologicalMarketConsensusBlock;
 holdout:D1ChronologicalMarketConsensusBlock;
 live_promotion_allowed:false;
 note:string;
}
export interface D1MegaPackageMetrics {
 packages:number;wins:number;losses:number;hit_rate_percent:number|null;
 mean_model_package_probability_percent:number|null;
 mean_market_package_probability_percent:number|null;
 model_brier_score:number|null;market_brier_score:number|null;
}
export interface D1MegaPackageStrategySplit {
 days:number;main_reservations:number;mega_packages:D1MegaPackageMetrics;
}
export interface D1MegaPackageStrategyReport {
 strategy:"MODEL_PROBABILITY"|"MARKET_FAIR_PROBABILITY"|"BLENDED_50_50"|"CONSERVATIVE_MIN";
 development:D1MegaPackageStrategySplit;
 validation:D1MegaPackageStrategySplit;
 holdout:D1MegaPackageStrategySplit;
}
export interface D1MegaPackageMarketBacktest {
 status:"insufficient_sample"|"reviewable";
 eligible_days:number;paired_days:number;packages_per_day:number;legs_per_package:number;
 minimum_validation_holdout_packages:number;
 development_winner:D1MegaPackageStrategyReport["strategy"]|null;
 strategies:D1MegaPackageStrategyReport[];
 live_promotion_allowed:false;
 note:string;
}
export interface D1ProviderForecastComparison {
 paired_fixtures:number;minimum_sample_size:number;status:"insufficient_sample"|"reviewable";
 moneyball:D1ForecastQualityMetrics|null;api_football:D1ForecastQualityMetrics|null;
 api_football_accuracy_delta_percentage_points:number|null;api_football_brier_delta:number|null;
 api_football_log_loss_delta:number|null;note:string;snapshots_available:number;snapshots_no_data:number;
}
export interface MainValueShadowMetrics {
 picks:number;wins:number;losses:number;hit_rate_percent:number|null;
 stake_eur:number;returned_eur:number;net_profit_eur:number;roi_percent:number|null;
 average_odds:number|null;brier_score:number|null;
}
export interface MainValueShadowSplit {
 days:number;baseline:MainValueShadowMetrics;value:MainValueShadowMetrics;paired_days:number;
 net_profit_change_eur:number;roi_change_percentage_points:number|null;hit_rate_change_percentage_points:number|null;
}
export interface D1CouponPackageQualityGroup {
 coupon_type:"MAIN"|"MEGA"|"JACKPOT"|"TADZIA";
 leg_count:number;
 sample:number;
 wins:number;
 losses:number;
 hit_rate_percent:number;
 mean_predicted_probability_percent:number;
 calibration_gap_percentage_points:number;
 brier_score:number;
 log_loss:number;
 sample_warning:boolean;
}
export interface D1CouponPackageQualityReport {
 status:"insufficient_sample"|"reviewable";
 history_start_utc:string;
 eligible_coupons:number;
 excluded_coupons:number;
 minimum_sample_size:number;
 groups:D1CouponPackageQualityGroup[];
 note:string;
}
export interface D1Statistics {
 predictions:{total:number;approved:number;rejected:number;pending:number;won:number;lost:number;win_rate:number|null};
 selection_groups:{selected:{total:number;approved:number;rejected:number;pending:number;won:number;lost:number;win_rate:number|null};approved_unselected:{total:number;won:number;lost:number;pending:number;void:number;win_rate:number|null};rejected_unselected:{total:number}};
 coupons:{total:number;pending:number;won:number;lost:number;void:number};
 finance:{total_staked:number|null;total_returned:number|null;net_profit:number|null;ledger_incomplete:number;bankroll:number|null;currency:string};
 markets:Array<{market:string;total:number;approved:number;rejected:number;approved_unselected?:{total:number;pending:number;won:number;lost:number;void:number;win_rate:number|null}|null}>;
 market_calibration:{sample:number;minimum_sample_size:number;groups:D1MarketSelectionCalibration[]};
 coupon_package_quality:D1CouponPackageQualityReport;
 market_consensus_settlement:D1MarketConsensusSettlementComparison;
 market_consensus_chronological:D1ChronologicalMarketConsensusReport;
 mega_package_market_backtest:D1MegaPackageMarketBacktest;
 main_value_shadow:{
  status:"insufficient_history"|"ready";
  policy:{baseline:string;value:string;stake_eur:number;picks_per_day:number;quote_max_age_hours:number};
  eligible_days:number;paired_days:number;
  development:MainValueShadowSplit;validation:MainValueShadowSplit;holdout:MainValueShadowSplit;
  promotion_gate_passed:false;promotion_gate_reason:string;note:string;
 };
 market_odds_shadow:{status:"ready"|"insufficient_quotes"|"insufficient_bookmakers";quote_rows_considered:number;complete_bookmaker_markets:number;predictions_reviewed:number;predictions_with_consensus:number;predictions_without_consensus:number;minimum_bookmakers:number;groups:Array<{market:string;selection:string;sample:number;bookmakers:number;mean_model_probability_percent:number;mean_market_probability_percent:number;mean_edge_percentage_points:number;model_above_market:number;model_below_market:number}>;note:string};
 provider_forecast_comparison:D1ProviderForecastComparison;
 fresh_quotes:number;
}
export async function fetchD1MatchPage(date?: string, scope?: "europe"|"europe_tomorrow"|"global"):Promise<D1MatchPage>{
 const params=new URLSearchParams();
 if(date)params.set("date",date);
 if(scope)params.set("scope",scope);
 const query=params.toString();
 const suffix=query?"?"+query:"";
 try{
  return await d1Request<D1ApiEnvelope&D1MatchPage>("/api/d1/matches"+suffix);
 }catch(primaryError){
  const message=primaryError instanceof Error?primaryError.message:String(primaryError);
  const retryable=message.includes("(503)")||message.includes("MATCHES_QUERY_FAILED")||
   message.toLowerCase().includes("resource limits")||message.includes("Worker script");
  if(!retryable||(scope!=="europe"&&scope!=="europe_tomorrow"))throw primaryError;

  // If the full prediction/forecast fan-out is terminated by Cloudflare,
  // recover navigation with the indexed fixture-only endpoint. This fallback
  // is read-only and explicitly marks forecasts/predictions as unavailable.
  const coreParams=new URLSearchParams();
  if(date)coreParams.set("date",date);
  coreParams.set("scope",scope);
  try{
   return await d1Request<D1ApiEnvelope&D1MatchPage>("/api/d1/matches-core?"+coreParams.toString());
  }catch(coreError){
   const fallbackMessage=coreError instanceof Error?coreError.message:String(coreError);
   throw new Error(message+"; core fallback also failed: "+fallbackMessage);
  }
 }
}

export interface D1AssistantShareLink {
 url: string;
 expires_at: string;
 expires_in_minutes: number;
 fixtures: number;
 predictions: number;
 note: string;
}

/**
 * Create a short-lived, read-only EUROPA diagnostic link for a one-time
 * assistant review. The Worker reads the user's D1 scan and allowlists fields;
 * the API-Football browser key and Moneyball session cookie are never exported.
 */
export async function createD1AssistantShareLink(date: string): Promise<D1AssistantShareLink> {
 const result=await d1Request<D1ApiEnvelope&D1AssistantShareLink>(
  "/api/d1/assistant-share",
  {method:"POST",body:JSON.stringify({date,scope:"europe"})},
 );
 return {
  url:String(result.url??""),
  expires_at:String(result.expires_at??""),
  expires_in_minutes:Number(result.expires_in_minutes??15),
  fixtures:Number(result.fixtures??0),
  predictions:Number(result.predictions??0),
  note:String(result.note??""),
 };
}
export interface D1ApiFootballCooldown {
 blocked: boolean;
 blocked_until: string | null;
 source: string | null;
 failure_code: string | null;
}

export async function fetchD1ApiFootballCooldown():Promise<D1ApiFootballCooldown>{
 const result=await d1Request<D1ApiEnvelope&D1ApiFootballCooldown>("/api/d1/api-football/cooldown");
 return {
  blocked:result.blocked===true,
  blocked_until:typeof result.blocked_until==="string"?result.blocked_until:null,
  source:typeof result.source==="string"?result.source:null,
  failure_code:typeof result.failure_code==="string"?result.failure_code:null,
 };
}

/**
 * A manual EUROPA history refresh may use the saved browser key from the
 * user's phone while the shared Cloudflare egress is cooling down. This is
 * never available to automatic scans, disabled history scans, or GLOBAL.
 * The browser fetch still checks the provider's actual daily/minute quota.
 */
export function canUseManualEuropeanHistoryFallback(
 scanScope:"europe"|"global",
 includeTeamHistory:boolean,
 hasLocalApiKey:boolean,
):boolean{
 return scanScope==="europe"&&includeTeamHistory&&hasLocalApiKey;
}

function nextBrusselsDayKey(day: string): string {
 const year=Number(day.slice(0,4));
 const month=Number(day.slice(5,7));
 const date=Number(day.slice(8,10));
 return new Date(Date.UTC(year,month-1,date+1)).toISOString().slice(0,10);
}

const EUROPEAN_HISTORY_IMPORT_CHUNK_SIZE = 250;

interface EuropeanHistoryImportChunkResponse {
  fixtures_received: number;
  eligible_fixtures: number;
  results_saved: number;
  fixtures_skipped: number;
  persistence_warnings?: Array<{
    external_fixture_id: string;
    stage: "MATCHES" | "RESULTS";
    code: string;
    statement_offset?: number;
    detail?: string;
  }>;
}

/**
 * Import already-fetched browser history in small idempotent Worker requests.
 * The provider is contacted only by the phone. The per-date IndexedDB cursor
 * is advanced only after a chunk is confirmed, so a 503 can replay the same
 * chunk without another API-Football request.
 */
async function importStagedEuropeanHistory(
  payload: BrowserOddsInput,
  targetDate: string,
): Promise<BrowserOddsInput> {
  if (
    payload.api_football_scan_scope !== "europe" ||
    !payload.api_football_history_stats
  ) return payload;

  const rows = Array.isArray(payload.api_football_history)
    ? payload.api_football_history
    : [];
  let progress = await loadPendingBrowserApiFootballHistoryProgress(targetDate, "europe");
  if (progress.cursor > rows.length) {
    throw new Error("Zapisany kursor historii EUROPA nie pasuje do pakietu danych. Nie pobieram ponownie API-Football.");
  }

  for (let offset = progress.cursor; offset < rows.length; offset += EUROPEAN_HISTORY_IMPORT_CHUNK_SIZE) {
    const chunk = rows.slice(offset, offset + EUROPEAN_HISTORY_IMPORT_CHUNK_SIZE);
    const response = await d1Request<D1ApiEnvelope & EuropeanHistoryImportChunkResponse>(
      "/api/d1/scan/history/import",
      {
        method: "POST",
        body: JSON.stringify({
          scan_date: targetDate,
          batch_index: Math.floor(offset / EUROPEAN_HISTORY_IMPORT_CHUNK_SIZE),
          items: chunk,
        }),
      },
    );
    progress = await advancePendingBrowserApiFootballHistoryProgress(
      targetDate,
      "europe",
      {
        cursor: offset + chunk.length,
        fixtures_received: response.fixtures_received,
        eligible_fixtures: response.eligible_fixtures,
        results_saved: response.results_saved,
        fixtures_skipped: response.fixtures_skipped,
        persistence_warnings: response.persistence_warnings ?? [],
      },
    );
  }

  return {
    ...payload,
    api_football_history: [],
    api_football_history_stats: {
      ...payload.api_football_history_stats,
      server_imported_history: true,
      server_imported_fixtures_received: progress.fixtures_received,
      server_imported_eligible_fixtures: progress.eligible_fixtures,
      server_imported_results_saved: progress.results_saved,
      server_imported_fixtures_skipped: progress.fixtures_skipped,
      server_imported_persistence_warnings: progress.persistence_warnings,
    },
  };
}

export async function runD1DailyScan(
 scanScope:"europe"|"global"="europe",
 // EUROPA automatically supplements archived history when the browser key exists.
 // GLOBAL remains isolated and does not inherit this fallback.
 includeTeamHistory=scanScope==="europe",
 forceIndependentGlobal=false,
 targetDate=brusselsDateKey(),
):Promise<D1ScanResult>{
 const today=brusselsDateKey();
 const tomorrowAnalysisOnly=scanScope==="europe"&&targetDate===nextBrusselsDayKey(today);
 if(targetDate!==today&&!tomorrowAnalysisOnly)throw new Error("Można analizować tylko dzisiejsze lub jutrzejsze mecze.");
 if(scanScope==="global"&&targetDate!==today)throw new Error("Tryb GLOBAL obsługuje wyłącznie dzisiejsze mecze.");
 const providerScope:ApiFootballScanScope=scanScope==="global"?"global":tomorrowAnalysisOnly?"europe_tomorrow":"europe";
 const localApiKey=readBrowserApiFootballKey();
 // A local browser key can use the phone's own network when Worker egress is
 // rate-limited. Otherwise, GLOBAL prefers the already-configured server key
 // (never sent to the browser) before using the independent PropLine fallback.
 const globalBrowserTransport=scanScope==="global"&&!forceIndependentGlobal&&Boolean(localApiKey);
 // Read the on-device recovery copy before asking the Worker for its cooldown
 // state. If the Worker is temporarily unable to answer, this still guarantees
 // that the payload remains available and no API-Football request is repeated.
 let stagedPayload:BrowserOddsInput|null=null;
 if(scanScope==="europe"||globalBrowserTransport){
  try{
   stagedPayload=await loadPendingBrowserApiFootballScan(targetDate,providerScope);
  }catch(error){
   throw new Error("Nie mogę bezpiecznie odczytać lokalnej kopii skanu. Nie pobieram ponownie API-Football. "+(error instanceof Error?error.message:"Błąd pamięci wznowienia."));
  }
 }
 const cooldown=await fetchD1ApiFootballCooldown();
 const manualEuropeanHistoryFallback=canUseManualEuropeanHistoryFallback(
  scanScope,includeTeamHistory,Boolean(localApiKey),
 );
 const localEuropeanTomorrowTransport=tomorrowAnalysisOnly&&Boolean(localApiKey);
 let workerApiFootballConfigured=false;
 let workerApiFootballStatusUnavailable=false;
 if(scanScope==="global"&&!forceIndependentGlobal&&!localApiKey&&!cooldown.blocked){
  try{
   const health=await fetchD1Health();
   workerApiFootballConfigured=health.api_football_key_configured===true;
  }catch{
   workerApiFootballStatusUnavailable=true;
  }
  if(workerApiFootballConfigured){
   return await d1Request<D1ApiEnvelope&D1ScanResult>("/api/d1/scan/run",{
    method:"POST",
    body:JSON.stringify({
     api_football_source:"worker",
     api_football_date:brusselsDateKey(),
     api_football_scan_scope:"global",
    }),
   });
  }
 }
 if(scanScope==="global"&&(forceIndependentGlobal||(cooldown.blocked&&!globalBrowserTransport)||(!localApiKey&&!workerApiFootballConfigured))){
  const independentReason=forceIndependentGlobal
   ?"local_api_quota_guard"
   :cooldown.blocked
    ?cooldown.failure_code??"PROVIDER_ERROR"
    :workerApiFootballStatusUnavailable
     ?"WORKER_API_KEY_STATUS_UNAVAILABLE"
     :"WORKER_API_KEY_NOT_CONFIGURED";
   // GLOBAL has a no-API fallback path: send an empty, explicitly failed
   // provider payload so the server can discover fixtures from independent
   // FootyNomad data. This does not retry API-Football or consume its quota.
   const fallbackInput={
    api_football_source:"browser",
    api_football_date:today,
    api_football_scan_scope:"global",
    api_football_fixture_source:"api-football",
    api_football_fixtures:[],
    api_football_fixture_error:{
     code:independentReason==="RATE_LIMIT"?"RATE_LIMIT":"PROVIDER_ERROR",
     message:forceIndependentGlobal?"Local API-Football quota guard active; using independent GLOBAL fixture fallback.":"API-Football cooldown active; using independent GLOBAL fixture fallback.",
     http_status:null,
    },
    api_football_error:null,
    api_football_odds:[],
    api_football_odds_pages_fetched:0,
    api_football_odds_pages_total:0,
    api_football_odds_complete:false,
    api_football_history:[],
    api_football_history_stats:{
     teams_total:0,teams_requested:0,teams_pending:0,fixtures_received:0,cached_teams:0,complete:false,
     error:{
      code:independentReason==="RATE_LIMIT"?"RATE_LIMIT":"PROVIDER_ERROR",
      message:forceIndependentGlobal?"Lokalny limit API-Football wstrzymał uzupełnianie historii. GLOBAL użył niezależnego terminarza bez zapytań do API-Football.":"Uzupełnianie historii GLOBAL pominięto z powodu aktywnego cooldownu API-Football. Nie wysłano zapytań historii.",
      http_status:null,
     },
    },
    api_football_predictions:[],
   };
   return await d1Request<D1ApiEnvelope&D1ScanResult>("/api/d1/scan/run",{method:"POST",body:JSON.stringify(fallbackInput)});
 }
 if(cooldown.blocked&&!globalBrowserTransport&&!manualEuropeanHistoryFallback&&!localEuropeanTomorrowTransport&&!stagedPayload){
  const next=cooldown.blocked_until
   ?new Date(cooldown.blocked_until).toLocaleTimeString("pl-BE",{hour:"2-digit",minute:"2-digit"})
   :"za kilka minut";
  const reason=cooldown.failure_code==="RATE_LIMIT"
   ?"dostawca zwrócił limit 429"
   :"nie udało się potwierdzić stanu limitu";
  throw new Error("Skan API-Football wstrzymany do "+next+": "+reason+". EUROPA pozostaje wstrzymana; GLOBAL może użyć niezależnego źródła terminarza.");
 }

 // Check the server-side lock for the exact target date/scope before any
 // provider request. A Worker terminated by Cloudflare leaves a started row
 // for ten minutes; the saved local payload is replayed after that lease.
 const latestScan=await fetchD1LatestScanRun(targetDate,providerScope);
 const latestMatchesScope=latestScan!==null;
 if(latestMatchesScope&&latestScan?.scan_date===targetDate&&latestScan.status==="started"){
  const startedAt=Date.parse(latestScan.started_at);
  const elapsed=Date.now()-startedAt;
  if(Number.isFinite(startedAt)&&elapsed>=0&&elapsed<10*60*1000){
   const next=new Date(startedAt+10*60*1000).toLocaleTimeString("pl-BE",{hour:"2-digit",minute:"2-digit"});
   throw new Error("Poprzedni skan MONEYBALL nadal trwa. Spróbuj ponownie po "+next+"; nie pobieram kolejnych stron, żeby nie zużyć limitu API ani nie zgubić kursów.");
  }
 }
 reconcileBrowserApiFootballOddsCursor({
  date:targetDate,
  status:latestMatchesScope?latestScan?.status??"": "",
  notes:latestMatchesScope?latestScan?.notes??null:null,
  scope:providerScope,
 });

 // D1 is checked before any API-Football request. If the database is already
 // overloaded, fail here without spending the user's provider quota.
 if(scanScope==="europe"){
  let preflight:D1ScanPreflightResult;
  try{
   preflight=await fetchD1ScanPreflight();
  }catch(error){
   throw new Error("Kontrola D1 nie powiodła się przed pobraniem danych. Nie wysłano żadnych zapytań API-Football. "+(error instanceof Error?error.message:"Błąd diagnostyki D1."));
  }
  if(preflight.ready!==true){
   const detail=preflight.diagnostic_code??preflight.diagnostic_stage??"D1_NOT_READY";
   throw new Error("D1 nie jest gotowe ("+detail+"). Nie wysłano żadnych zapytań API-Football ani nie zmieniono kursów. Skan pozostaje bezpiecznie wstrzymany.");
  }
 }

 // If a prior Worker attempt was terminated, replay the exact provider payload
 // saved on this device. This path makes zero API-Football requests and never
 // advances or rewinds the already captured odds cursor.
 if(stagedPayload){
  const workerPayload=await importStagedEuropeanHistory(stagedPayload,targetDate);
  const result=await d1Request<D1ApiEnvelope&D1ScanResult>("/api/d1/scan/run",{
   method:"POST",body:JSON.stringify(workerPayload),
  });
  await clearPendingBrowserApiFootballScan(targetDate,providerScope);
  return {...result,staged_payload_reused:true};
 }

 // Verify that this device can durably keep the prepared scan before spending
 // provider quota. IndexedDB is separate from localStorage and preserves the
 // full fixture/odds response across app reloads and failed Worker requests.
 await assertBrowserApiFootballScanStagingAvailable();
 const cursorBefore=snapshotBrowserApiFootballOddsCursor(providerScope);
 let providerInput:BrowserOddsInput;
 try{
  providerInput=await prepareBrowserApiFootballScanInput(
   targetDate,undefined,includeTeamHistory,providerScope,
  );
  await savePendingBrowserApiFootballScan(providerInput);
 }catch(error){
  const stagedAfterError=await loadPendingBrowserApiFootballScan(targetDate,providerScope).catch(()=>null);
  if(!stagedAfterError)restoreBrowserApiFootballOddsCursor(cursorBefore,providerScope);
  throw new Error(
   "Nie udało się przygotować i zabezpieczyć danych skanu na urządzeniu. "+
   (stagedAfterError
    ?"Dane zostały zachowane do wznowienia; nie pobieraj ich ponownie."
    :"Nie wysłano ich do Workera; kursor przywrócono.")+
   " "+(error instanceof Error?error.message:"Błąd przygotowania danych."),
  );
 }

 // Import large history payloads through bounded, replayable batches before
 // starting the expensive prediction Worker. A failed batch is resumed by its
 // IndexedDB cursor and never re-fetches API-Football.
 const workerPayload=await importStagedEuropeanHistory(providerInput,targetDate);
 // Once staged, never roll the provider cursor back on a D1/Worker failure.
 // The next manual retry reuses this payload and does not consume quota again.
 const result=await d1Request<D1ApiEnvelope&D1ScanResult>("/api/d1/scan/run",{
  method:"POST",body:JSON.stringify(workerPayload),
 });
 await clearPendingBrowserApiFootballScan(targetDate,providerScope);
 return result;
}
export async function fetchD1History(limit = 100, cursor: D1HistoryCursor | null = null): Promise<D1HistoryResult> {
  const params = new URLSearchParams({ limit: String(Math.max(1, Math.min(100, limit))) });
  if (cursor) {
    params.set("before_created_at", cursor.created_at);
    params.set("before_id", cursor.id);
  }
  return await d1Request<D1ApiEnvelope & D1HistoryResult>("/api/d1/history?" + params.toString());
}
export async function fetchD1Statistics():Promise<D1Statistics>{return await d1Request<D1ApiEnvelope&D1Statistics>("/api/d1/statistics");}


export interface D1TrackerUnclassifiedRecord {
  entity_type: "prediction" | "coupon";
  entity_id: string;
  label: string;
  detail: string;
  created_at: string;
}
export interface D1TrackerSourceAuditRow {
  id: string;
  entity_type: "prediction" | "coupon";
  entity_id: string;
  previous_source_class: string | null;
  new_source_class: "USER" | "MODEL" | "PAPER";
  note: string | null;
  changed_by: string;
  changed_at: string;
}
export async function fetchD1TrackerCategories(): Promise<TrackerCategory[]> {
  const result = await d1Request<D1ApiEnvelope & { categories: TrackerCategory[] }>("/api/d1/tracker/categories");
  return result.categories ?? [];
}
export async function fetchD1TrackerCategorySummary(): Promise<TrackerCategorySummary> {
  const result = await d1Request<D1ApiEnvelope & TrackerCategorySummary>("/api/d1/tracker/category-summary");
  return {
    categories: result.categories ?? [],
    decisions: result.decisions ?? [],
    prediction_sources: result.prediction_sources ?? [],
    coupon_sources: result.coupon_sources ?? [],
    prediction_settlements: result.prediction_settlements ?? [],
    coupon_settlements: result.coupon_settlements ?? [],
  };
}
export async function fetchD1JackpotEntries(): Promise<JackpotEntry[]> {
  const result = await d1Request<D1ApiEnvelope & { entries: JackpotEntry[] }>("/api/d1/tracker/jackpot");
  return result.entries ?? [];
}
export async function createD1JackpotEntry(args: { couponId: string; title: string }): Promise<{ id: string }> {
  const result = await d1Request<D1ApiEnvelope & { id: string }>("/api/d1/tracker/jackpot", {
    method: "POST",
    body: JSON.stringify({ coupon_id: args.couponId, title: args.title.trim() }),
  });
  return { id: result.id };
}
export async function createD1TrackerCategory(args: { name: string; key: string; group: "CORE" | "SPORT"; sortOrder: number }): Promise<{ id: string }> {
  const result = await d1Request<D1ApiEnvelope & { id: string }>("/api/d1/tracker/categories", {
    method: "POST",
    body: JSON.stringify({ action: "create", category_key: args.key, display_name: args.name.trim(), category_group: args.group, sort_order: args.sortOrder }),
  });
  return { id: result.id };
}
export async function updateD1TrackerCategory(args: { id: string; name: string; description: string }): Promise<void> {
  await d1Request<D1ApiEnvelope>("/api/d1/tracker/categories", {
    method: "POST",
    body: JSON.stringify({ action: "update", id: args.id, display_name: args.name.trim(), description: args.description.trim() || null }),
  });
}
export async function archiveD1TrackerCategory(args: { id: string; isActive: boolean }): Promise<void> {
  await d1Request<D1ApiEnvelope>("/api/d1/tracker/categories", {
    method: "POST",
    body: JSON.stringify({ action: "archive", id: args.id, is_active: args.isActive }),
  });
}
export async function fetchD1TrackerUnclassifiedPage(entityType: "prediction" | "coupon", offset = 0, limit = 51): Promise<D1TrackerUnclassifiedRecord[]> {
  const params = new URLSearchParams({ entity_type: entityType, offset: String(Math.max(0, offset)), limit: String(Math.max(1, Math.min(100, limit))) });
  const result = await d1Request<D1ApiEnvelope & { rows: D1TrackerUnclassifiedRecord[] }>("/api/d1/tracker/unclassified?" + params.toString());
  return result.rows ?? [];
}
export async function classifyD1TrackerSource(args: { entityType: "prediction" | "coupon"; ids: string[]; sourceClass: "USER" | "MODEL" | "PAPER"; note?: string }): Promise<number> {
  const result = await d1Request<D1ApiEnvelope & { changed: number; already_classified: number }>("/api/d1/tracker/classify", {
    method: "POST",
    body: JSON.stringify({ entity_type: args.entityType, entity_ids: args.ids, source_class: args.sourceClass, note: args.note?.trim() || null }),
  });
  return Number(result.changed ?? 0);
}
export async function fetchD1TrackerSourceAudit(limit = 25): Promise<D1TrackerSourceAuditRow[]> {
  const params = new URLSearchParams({ offset: "0", limit: String(Math.max(1, Math.min(500, limit))) });
  const result = await d1Request<D1ApiEnvelope & { rows: D1TrackerSourceAuditRow[] }>("/api/d1/tracker/source-audit?" + params.toString());
  return result.rows ?? [];
}
export async function fetchD1TrackerSourceAuditPage(offset = 0, limit = 500): Promise<D1TrackerSourceAuditRow[]> {
  const params = new URLSearchParams({ offset: String(Math.max(0, offset)), limit: String(Math.max(1, Math.min(500, limit))) });
  const result = await d1Request<D1ApiEnvelope & { rows: D1TrackerSourceAuditRow[] }>("/api/d1/tracker/source-audit?" + params.toString());
  return result.rows ?? [];
}
export async function restoreD1TrackerSourceAudit(rows: Record<string, unknown>[]): Promise<number> {
  if (!rows.length) return 0;
  let restored = 0;
  for (let offset = 0; offset < rows.length; offset += 500) {
    const chunk = rows.slice(offset, offset + 500);
    const result = await d1Request<D1ApiEnvelope & { restored: number }>("/api/d1/tracker/source-audit-restore", {
      method: "POST",
      body: JSON.stringify({ rows: chunk }),
    });
    restored += Number(result.restored ?? 0);
  }
  return restored;
}
export async function fetchD1Coupons(): Promise<Coupon[]> {
  const result = await d1Request<D1ApiEnvelope & { coupons: Coupon[] }>("/api/d1/coupons");
  return result.coupons ?? [];
}

export async function fetchD1CouponFinanceSummary(): Promise<CouponFinanceSummary> {
  const result = await d1Request<D1ApiEnvelope & { summary: CouponFinanceSummary }>("/api/d1/coupon-finance");
  return result.summary;
}

export async function fetchD1DashboardSummary(): Promise<DashboardSummary> {
  const result = await d1Request<D1ApiEnvelope & DashboardSummary>("/api/d1/dashboard-summary");
  return {
    matches_today: Number(result.matches_today ?? 0),
    bankroll: result.bankroll == null ? null : Number(result.bankroll),
    coupons_in_play: Number(result.coupons_in_play ?? 0),
    candidates: Number(result.candidates ?? 0),
    to_settle: Number(result.to_settle ?? 0),
    hit_rates: result.hit_rates ?? {},
  };
}
export async function fetchD1DashboardSelectedPicks(): Promise<DashboardSelectedPick[]> {
  const result = await d1Request<D1ApiEnvelope & { picks: DashboardSelectedPick[] }>("/api/d1/dashboard-selected-picks");
  return result.picks ?? [];
}
