import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  latestTipsAuditSnapshotBeforeKickoff,
  matchTipsAuditRowsToGlobalTargets,
  parseTipsAuditManifestCsv,
  parseTipsAuditPublicMarketCsv,
  verifyTipsAuditPreKickoffSnapshot,
} from "./tipsaudit-public-market-evidence";
import type { D1DatabaseBinding, D1Result, D1Statement } from "../../server/utils/d1-auth";
import type { HistoricalMatchRow } from "../../server/utils/d1-prediction-engine";
import { summarizeGlobalG3DiscoveryBudget } from "../../server/utils/d1-global-g3-import-policy";
import { ODDSPAPI_GLOBAL_G3_DISCOVERY_REQUEST_RESERVE } from "../../server/utils/d1-oddspapi";
import {
  ODDSRELAY_G3_DATASET_PREFIX,
  summarizeOddsRelayG3PublicHealth,
} from "../../server/utils/d1-global-g3-oddsrelay";
import {
  buildGlobalOwnerG3Report,
  readGlobalOwnerHistoryRows,
  buildGlobalOwnerMarketQuoteQueries,
  buildGlobalOwnerOddsArchiveMatchQueries,
  buildGlobalOwnerMarketProbabilities,
  readGlobalOwnerArchiveHistoryForBenchmark,
  getGlobalOwnerArchiveHistoryFallbackCode,
  readGlobalOwnerMarketQuoteRows,
  readGlobalOwnerOddsArchiveMatches,
  resolveGlobalOwnerOddsArchiveLinks,
  isEligibleGlobalOwnerHistoryRow,
  deduplicateGlobalOwnerG3Targets,
  GLOBAL_OWNER_G3_SOURCE_ROWS_HARD_LIMIT,
  type GlobalOwnerHistoryInput,
  type GlobalOwnerMarketQuoteRow,
  summarizeGlobalOwnerArchiveFloorEligibility,
} from "../../server/utils/d1-global-owner-history-benchmark";

const HISTORY_START_AT = "2024-01-01T00:00:00.000Z";
const OUTPUT_PATH = resolve(process.env.G3_REPORT_PATH ?? "artifacts/global-owner-g3-report.json");

interface D1ApiResult {
  success?: boolean;
  error?: string;
  results?: Record<string, unknown>[];
  meta?: {
    changes?: number;
    last_row_id?: number;
    duration?: number;
  };
}

interface D1ApiResponse {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: D1ApiResult[];
}

interface BoundQuery {
  sql: string;
  params: string[];
}

class CloudflareRestStatement implements D1Statement {
  private parameters: Array<string | number | null> = [];

  constructor(private readonly databaseId: string, private readonly sql: string) {}

  bind(...values: (string | number | null)[]): D1Statement {
    this.parameters = values;
    return this;
  }

  toQuery(): BoundQuery {
    return {
      sql: this.sql,
      params: this.parameters.map(value => value == null ? "" : String(value)),
    };
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }> {
    const results = await callD1(this.databaseId, this.toQuery());
    const first = results[0];
    if (!first || first.success !== true) throw new Error("D1_QUERY_FAILED");
    return { results: (first.results ?? []) as T[], success: true };
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const result = await this.all<T>();
    return result.results[0] ?? null;
  }

  async run(): Promise<D1Result> {
    const results = await callD1(this.databaseId, this.toQuery());
    const first = results[0];
    if (!first || first.success !== true) throw new Error("D1_QUERY_FAILED");
    return {
      success: true,
      results: first.results ?? [],
      meta: first.meta,
    };
  }
}

class CloudflareRestDatabase implements D1DatabaseBinding {
  constructor(private readonly databaseId: string) {}

  prepare(sql: string): D1Statement {
    return new CloudflareRestStatement(this.databaseId, sql);
  }

  async batch(statements: D1Statement[]): Promise<D1Result[]> {
    // Cloudflare's REST control plane has its own global API rate limit.
    // Execute one single-query request at a time; callD1 retries 429/5xx using
    // Retry-After or bounded exponential backoff. The SQL itself still covers
    // up to twenty owner targets per query.
    const normalized = statements.map(statement => {
      if (!(statement instanceof CloudflareRestStatement)) {
        throw new Error("D1_UNSUPPORTED_STATEMENT");
      }
      return statement.toQuery();
    });
    const output: D1Result[] = [];
    for (const query of normalized) {
      const response = await callD1(this.databaseId, query);
      const item = response[0];
      if (!item || item.success !== true) {
        const detail = String(item?.error ?? "D1_QUERY_ITEM_FAILED")
          .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "[id]")
          .slice(0, 180);
        throw new Error("D1_SINGLE_QUERY_FAILED:" + detail);
      }
      output.push({
        success: true,
        results: item.results ?? [],
        meta: item.meta,
      });
    }
    return output;
  }
}

function retryDelayMs(header: string | null, attempt: number): number {
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(60_000, Math.max(1_000, seconds * 1_000));
    }
    const date = Date.parse(header);
    if (Number.isFinite(date)) {
      return Math.min(60_000, Math.max(1_000, date - Date.now()));
    }
  }
  return Math.min(8_000, 1_000 * (2 ** attempt));
}

async function callD1(
  databaseId: string,
  body: BoundQuery | { batch: BoundQuery[] },
): Promise<D1ApiResult[]> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !token) throw new Error("CLOUDFLARE_D1_CREDENTIALS_MISSING");

  const endpoint =
    "https://api.cloudflare.com/client/v4/accounts/" + accountId + "/d1/database/" + databaseId + "/query";
  const maximumAttempts = 4;
  for (let attempt = 0; attempt < maximumAttempts; attempt += 1) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });

    if (response.status === 429 || response.status >= 500) {
      if (attempt + 1 >= maximumAttempts) {
        throw new Error("CLOUDFLARE_D1_HTTP_" + response.status);
      }
      await new Promise(resolve =>
        setTimeout(resolve, retryDelayMs(response.headers.get("retry-after"), attempt))
      );
      continue;
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      let apiCode = "";
      let apiMessage = "";
      try {
        const errorPayload = JSON.parse(errorText) as {
          errors?: Array<{ code?: number; message?: string }>;
        };
        apiCode = String(errorPayload.errors?.[0]?.code ?? "");
        apiMessage = String(errorPayload.errors?.[0]?.message ?? "")
          .replace(/[\\r\\n\\t]+/g, " ")
          .replace(/[^A-Za-z0-9 _.,:;()/-]/g, "")
          .slice(0, 180);
      } catch {
        // Never echo an HTML page or an unstructured response into audit artifacts.
      }
      throw new Error(
        "CLOUDFLARE_D1_HTTP_" + response.status +
        (apiCode ? "_CODE_" + apiCode : "") +
        (apiMessage ? "_DETAIL_" + apiMessage : ""),
      );
    }

    const payload = await response.json() as D1ApiResponse;
    if (payload.success !== true || !Array.isArray(payload.result)) {
      const code = payload.errors?.[0]?.code;
      throw new Error("CLOUDFLARE_D1_API_ERROR" + (code ? "_" + code : ""));
    }
    return payload.result;
  }
  throw new Error("CLOUDFLARE_D1_RETRY_EXHAUSTED");
}

function productionDatabaseId(config: string, binding: "DB" | "ODDS"): string {
  const pattern = new RegExp(
    '"binding"\\s*:\\s*"' + binding + '"[\\s\\S]*?"database_id"\\s*:\\s*"([^"]+)"',
  );
  const id = config.match(pattern)?.[1];
  if (!id) throw new Error("WRANGLER_DATABASE_ID_NOT_FOUND");
  return id;
}

function sanitizedReport(report: ReturnType<typeof buildGlobalOwnerG3Report>) {
  return {
    gate: report.gate,
    owner_verified_history_fixtures: report.owner_verified_history_fixtures,
    duplicate_fixture_ids_removed: report.duplicate_fixture_ids_removed,
    development: report.development,
    validation: report.validation,
    untouched_holdout: report.untouched_holdout,
    temperature_calibration_shadow: report.temperature_calibration_shadow,
    temperature_ece_shadow: report.temperature_ece_shadow,
    recency_parameter_shadow: report.recency_parameter_shadow,
    market_blend_shadow: report.market_blend_shadow,
    production_market_blend: report.production_market_blend,
    dixon_coles_temperature_shadow: report.dixon_coles_temperature_shadow,
    elo_blend_shadow: report.elo_blend_shadow,
    xg_blend_shadow: report.xg_blend_shadow,
    league_baseline_shadow: report.league_baseline_shadow,
    draw_calibration_shadow: report.draw_calibration_shadow,
    market_implied_comparison: report.market_implied_comparison,
    policy: report.policy,
    source_rows_truncated: report.source_rows_truncated,
    shared_archive_history_rows_read: report.shared_archive_history_rows_read,
    shared_archive_history_duplicates_ignored: report.shared_archive_history_duplicates_ignored,
    production_coupon_gate: report.production_coupon_gate,
  };
}

async function writeReport(value: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, JSON.stringify(value, null, 2) + "\n", "utf8");
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
}

let auditStage = "START";

async function main(): Promise<void> {
  auditStage = "READ_WRANGLER_CONFIG";
  const wranglerConfig = await readFile(resolve("wrangler.jsonc"), "utf8");
  const mainDb = new CloudflareRestDatabase(productionDatabaseId(wranglerConfig, "DB"));
  const oddsDb = new CloudflareRestDatabase(productionDatabaseId(wranglerConfig, "ODDS"));

  // Never mix accounts. The workflow is useful only when one active D1 account
  // is present; otherwise it stops without exposing any owner identifiers.
  auditStage = "ACTIVE_ACCOUNT_LOOKUP";
  const activeUsers = await mainDb.prepare(
    "SELECT id FROM app_users WHERE disabled=0 ORDER BY created_at ASC,id ASC LIMIT 2",
  ).all<{ id: string }>();
  const userRows = activeUsers.results ?? [];

  if (userRows.length !== 1 || !userRows[0]?.id) {
    await writeReport({
      status: userRows.length === 0 ? "BLOCKED_NO_ACTIVE_ACCOUNT" : "BLOCKED_MULTIPLE_ACTIVE_ACCOUNTS",
      active_accounts_seen: userRows.length,
      diagnostic_only: true,
      provider_requests_made: false,
      production_coupon_gate: "NOT_APPROVED_REQUIRES_G3_AND_G4_AND_G6",
    });
    return;
  }

  const ownerId = userRows[0].id;
  let oddsPapiImportProgress: Record<string, unknown> = { status: "unavailable" };
  auditStage = "ODDSPAPI_IMPORT_PROGRESS";
  try {
    const [planRow, schedulerRow] = await Promise.all([
      mainDb.prepare(
        "SELECT last_id,status,imported_rows,expected_rows,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
      ).bind("oddspapi_g3_history_v3:" + ownerId).first<{
        last_id: string | null;
        status: string | null;
        imported_rows: number | null;
        expected_rows: number | null;
        updated_at: string | null;
      }>(),
      mainDb.prepare(
        "SELECT last_id,status,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
      ).bind("oddspapi_g3_scheduler_v1:" + ownerId).first<{
        last_id: string | null;
        status: string | null;
        updated_at: string | null;
      }>(),
    ]);
    const parseState = (raw: string | null): Record<string, unknown> => {
      try {
        const value: unknown = JSON.parse(String(raw ?? "{}"));
        return value && typeof value === "object" && !Array.isArray(value)
          ? value as Record<string, unknown>
          : {};
      } catch {
        return {};
      }
    };
    const plan = parseState(planRow?.last_id ?? null);
    const planStats = plan["stats"] && typeof plan["stats"] === "object" && !Array.isArray(plan["stats"])
      ? plan["stats"] as Record<string, unknown>
      : {};
    const scheduler = parseState(schedulerRow?.last_id ?? null);
    oddsPapiImportProgress = {
      status: String(planRow?.status ?? "not_started"),
      phase: String(plan["phase"] ?? "not_started"),
      plan_version: Number(plan["version"] ?? 0),
      targets: Array.isArray(plan["targets"]) ? plan["targets"].length : 0,
      discovery_windows_total: Array.isArray(plan["discovery_windows"]) ? plan["discovery_windows"].length : 0,
      discovery_windows_queried: Number(planStats["discovery_windows_queried"] ?? 0),
      provider_fixtures_seen: Number(planStats["provider_fixtures_seen"] ?? 0),
      target_fixtures_matched: Number(planStats["target_fixtures_matched"] ?? 0),
      ambiguous_targets: Number(planStats["ambiguous_targets"] ?? 0),
      unmatched_targets: Number(planStats["unmatched_targets"] ?? 0),
      historical_fixtures_total: Array.isArray(plan["fixtures"]) ? plan["fixtures"].length : 0,
      historical_fixtures_queried: Number(planStats["historical_fixtures_queried"] ?? 0),
      historical_odds_requests: Number(planStats["historical_odds_requests"] ?? 0),
      fixtures_with_triplets: Number(planStats["fixtures_with_triplets"] ?? 0),
      fixtures_without_triplets: Number(planStats["fixtures_without_triplets"] ?? 0),
      quotes_saved: Number(planStats["quotes_saved"] ?? planRow?.imported_rows ?? 0),
      provider_errors: Number(planStats["provider_errors"] ?? 0),
      scheduler_status: String(schedulerRow?.status ?? "not_run"),
      scheduler_action: String(scheduler["action"] ?? ""),
      scheduler_phase: String(scheduler["phase"] ?? ""),
      scheduler_reason: String(scheduler["reason"] ?? "").split(":")[0].replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80),
      resume_at: scheduler["resume_at"] ?? null,
      scheduler_updated_at: schedulerRow?.updated_at ?? null,
      updated_at: planRow?.updated_at ?? null,
    };
  } catch {
    // Importer status is optional; never expose serialized owner plans or API keys.
    oddsPapiImportProgress = { status: "unavailable" };
  }

  let oddsRelayImportProgress: Record<string, unknown> = { status: "unavailable" };
  auditStage = "ODDSRELAY_IMPORT_PROGRESS";
  try {
    const oddsRelayRow = await mainDb.prepare(
      "SELECT last_id,status,imported_rows,updated_at FROM moneyball_import_state WHERE dataset=? LIMIT 1",
    ).bind(ODDSRELAY_G3_DATASET_PREFIX + ownerId).first<{
      last_id: string | null;
      status: string | null;
      imported_rows: number | null;
      updated_at: string | null;
    }>();
    oddsRelayImportProgress = summarizeOddsRelayG3PublicHealth(oddsRelayRow ?? null, ownerId);
  } catch {
    // The audit remains useful when the independent provider importer state
    // is temporarily unreadable; never expose owner-scoped D1 errors.
    oddsRelayImportProgress = { status: "unavailable" };
  }
  const generatedAt = new Date().toISOString();
  auditStage = "OWNER_VERIFIED_HISTORY_QUERY";
  const historyPage = await readGlobalOwnerHistoryRows(mainDb, ownerId, HISTORY_START_AT, generatedAt);
  const ownerRows = historyPage.rows;
  const sourceRowsTruncated = historyPage.source_rows_truncated;
  auditStage = "OWNER_ODDS_COVERAGE_DIAGNOSTIC";
  const g3TargetRows = deduplicateGlobalOwnerG3Targets(ownerRows.filter(isEligibleGlobalOwnerHistoryRow));

  let tipsAuditCoverage: Record<string, unknown> = {
    status: "NOT_REQUESTED",
    source: "TipsAudit",
    license: "CC-BY-4.0",
    attribution: "Data: TipsAudit",
    provider_requests_made: false,
  };
  if (process.env.G3_TIPSAUDIT_PUBLIC_AUDIT === "1") {
    try {
      const response = await fetch(
        "https://raw.githubusercontent.com/tipsaudit/track-record-public/main/datasets/tipsaudit-predictions-all.csv",
        { headers: { Accept: "text/csv" }, signal: AbortSignal.timeout(30_000) },
      );
      if (!response.ok) throw new Error("TIPSAUDIT_PUBLIC_CSV_HTTP_" + response.status);
      const parsedTipsAudit = parseTipsAuditPublicMarketCsv(await response.text());
      const coverage = matchTipsAuditRowsToGlobalTargets(
        parsedTipsAudit.rows,
        g3TargetRows.map(row => ({
          id: String(row.id ?? ""),
          kickoff_at: String(row.kickoff_at ?? ""),
          country: String(row.country ?? ""),
          competition: String(row.competition ?? ""),
          home_team: String(row.home_team ?? ""),
          away_team: String(row.away_team ?? ""),
        })),
      );
      const snapshotVerificationEnabled = process.env.G3_TIPSAUDIT_VERIFY_SNAPSHOTS === "1";
      const snapshotCounts = {
        attempted: 0,
        verified: 0,
        validation_verified: 0,
        holdout_verified: 0,
        validation_candidates_selected: 0,
        holdout_candidates_selected: 0,
        snapshots_read: 0,
        snapshots_missing: 0,
        snapshot_hash_mismatch: 0,
        snapshot_record_hash_mismatch: 0,
        snapshot_fixture_identity_mismatch: 0,
        snapshot_not_pre_kickoff: 0,
        snapshot_not_logged_pre_kickoff: 0,
        snapshot_teams_reversed: 0,
        snapshot_price_filled_after_kickoff: 0,
        snapshot_price_timestamp_invalid: 0,
        snapshot_price_mismatch: 0,
        snapshot_row_not_found: 0,
        snapshot_json_invalid: 0,
        no_pre_kickoff_snapshot: 0,
      };
      let remainingCandidatesNotChecked = 0;
      if (snapshotVerificationEnabled && coverage.accepted_unique_candidates > 0) {
        const manifestResponse = await fetch(
          "https://raw.githubusercontent.com/tipsaudit/track-record-public/main/manifest.csv",
          { headers: { Accept: "text/csv" }, signal: AbortSignal.timeout(30_000) },
        );
        if (!manifestResponse.ok) throw new Error("TIPSAUDIT_MANIFEST_HTTP_" + manifestResponse.status);
        const manifest = parseTipsAuditManifestCsv(await manifestResponse.text());
        const validationCandidates = coverage.candidates
          .filter(candidate => candidate.split === "validation")
          .sort((a, b) => a.kickoff_at.localeCompare(b.kickoff_at) || a.target_id.localeCompare(b.target_id))
          .slice(0, 40);
        const holdoutCandidates = coverage.candidates
          .filter(candidate => candidate.split === "untouched_holdout")
          .sort((a, b) => a.kickoff_at.localeCompare(b.kickoff_at) || a.target_id.localeCompare(b.target_id))
          .slice(0, 40);
        const selected = [...validationCandidates, ...holdoutCandidates];
        snapshotCounts.validation_candidates_selected = validationCandidates.length;
        snapshotCounts.holdout_candidates_selected = holdoutCandidates.length;
        remainingCandidatesNotChecked = Math.max(0,
          coverage.validation_candidates - validationCandidates.length +
          coverage.holdout_candidates - holdoutCandidates.length
        );
        const workByPath = new Map<string, {
          manifest: typeof manifest[number];
          candidates: typeof selected;
        }>();
        for (const candidate of selected) {
          const snapshot = latestTipsAuditSnapshotBeforeKickoff(manifest, candidate.kickoff_at);
          if (!snapshot) {
            snapshotCounts.no_pre_kickoff_snapshot += 1;
            continue;
          }
          const work = workByPath.get(snapshot.json_path) ?? { manifest: snapshot, candidates: [] };
          work.candidates.push(candidate);
          workByPath.set(snapshot.json_path, work);
        }
        const workItems = [...workByPath.values()];
        for (let offset = 0; offset < workItems.length; offset += 4) {
          const chunk = workItems.slice(offset, offset + 4);
          const fetched = await Promise.all(chunk.map(async work => {
            const response = await fetch(
              "https://raw.githubusercontent.com/tipsaudit/track-record-public/main/" + work.manifest.json_path,
              { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(45_000) },
            );
            return { work, ok: response.ok, text: response.ok ? await response.text() : "" };
          }));
          for (const result of fetched) {
            if (!result.ok) {
              snapshotCounts.snapshots_missing += 1;
              snapshotCounts.attempted += result.work.candidates.length;
              continue;
            }
            snapshotCounts.snapshots_read += 1;
            for (const candidate of result.work.candidates) {
              snapshotCounts.attempted += 1;
              const verification = await verifyTipsAuditPreKickoffSnapshot({
                candidate,
                manifest: result.work.manifest,
                snapshot_json: result.text,
              });
              if (verification.verified) {
                snapshotCounts.verified += 1;
                if (candidate.split === "validation") snapshotCounts.validation_verified += 1;
                if (candidate.split === "untouched_holdout") snapshotCounts.holdout_verified += 1;
              } else {
                const reasonToCounter: Record<string, keyof typeof snapshotCounts> = {
                  SNAPSHOT_HASH_MISMATCH: "snapshot_hash_mismatch",
                  SNAPSHOT_RECORD_HASH_MISMATCH: "snapshot_record_hash_mismatch",
                  SNAPSHOT_FIXTURE_IDENTITY_MISMATCH: "snapshot_fixture_identity_mismatch",
                  SNAPSHOT_NOT_PRE_KICKOFF: "snapshot_not_pre_kickoff",
                  SNAPSHOT_NOT_LOGGED_PRE_KICKOFF: "snapshot_not_logged_pre_kickoff",
                  SNAPSHOT_TEAMS_REVERSED: "snapshot_teams_reversed",
                  SNAPSHOT_PRICE_FILLED_AFTER_KICKOFF: "snapshot_price_filled_after_kickoff",
                  SNAPSHOT_ROW_NOT_FOUND: "snapshot_row_not_found",
                  SNAPSHOT_JSON_INVALID: "snapshot_json_invalid",
                };
                const counter = reasonToCounter[verification.reason];
                if (counter) snapshotCounts[counter] += 1;
              }
            }
          }
        }
      }
      tipsAuditCoverage = {
        status: snapshotVerificationEnabled ? "PRE_KICKOFF_SNAPSHOT_AUDIT_COMPLETE" : "CANDIDATES_ONLY_NOT_YET_SNAPSHOT_VERIFIED",
        source: "TipsAudit",
        source_url: "https://github.com/tipsaudit/track-record-public/tree/main/datasets",
        license: "CC-BY-4.0",
        attribution: "Data: TipsAudit",
        provider_requests_made: false,
        source_rows: parsedTipsAudit.source_rows,
        valid_rows: parsedTipsAudit.rows.length,
        rejected_rows: parsedTipsAudit.rejected_rows,
        exact_fixture_candidates: coverage.exact_fixture_candidates,
        accepted_unique_candidates: coverage.accepted_unique_candidates,
        near_match_diagnostics: coverage.near_match_diagnostics,
        ambiguous_source_rows: coverage.ambiguous_source_rows,
        ambiguous_target_matches: coverage.ambiguous_target_matches,
        development_candidates: coverage.development_candidates,
        validation_candidates: coverage.validation_candidates,
        untouched_holdout_candidates: coverage.holdout_candidates,
        snapshot_days_required: coverage.snapshot_days_required,
        snapshot_verification: snapshotCounts,
        remaining_validation_holdout_candidates_not_checked: remainingCandidatesNotChecked,
        enough_verified_validation_sample: snapshotCounts.validation_verified >= 30,
        enough_verified_holdout_sample: snapshotCounts.holdout_verified >= 30,
        import_authorized: false,
        note: "No quote is imported by this read-only audit. Only rows with exact fixture identity and a verified immutable pre-kickoff snapshot may enter a separate source-attributed importer.",
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "TIPSAUDIT_PUBLIC_AUDIT_FAILED";
      const statusMatch = message.match(/TIPSAUDIT_(?:PUBLIC_CSV|MANIFEST)_HTTP_([0-9]+)/);
      tipsAuditCoverage = {
        status: "UNAVAILABLE",
        source: "TipsAudit",
        license: "CC-BY-4.0",
        attribution: "Data: TipsAudit",
        provider_requests_made: false,
        error_code: statusMatch ? "TIPSAUDIT_HTTP_" + statusMatch[1] : message.split(":")[0].slice(0, 80),
      };
    }
  }

  let oddsCoverage: {
    status: "COMPLETE" | "UNAVAILABLE";
    owner_has_any_quotes: boolean | null;
    target_quote_rows: number | null;
    target_matches_with_quotes: number | null;
    target_prematch_1x2_rows: number | null;
    error_code?: string;
  } = {
    status: "UNAVAILABLE",
    owner_has_any_quotes: null,
    target_quote_rows: null,
    target_matches_with_quotes: null,
    target_prematch_1x2_rows: null,
    ...(sourceRowsTruncated ? { error_code: "SOURCE_SAMPLE_TRUNCATED" } : {}),
  };
  if (!sourceRowsTruncated) {
    try {
      const ownerHasQuotes = await oddsDb.prepare(
        "SELECT 1 AS found FROM provider_odds INDEXED BY provider_odds_owner_match_capture_idx WHERE owner_id=? LIMIT 1",
      ).bind(ownerId).first<{ found: number }>();
      oddsCoverage = {
        status: "COMPLETE",
        owner_has_any_quotes: Boolean(ownerHasQuotes),
        // Target-specific coverage is filled from the same indexed quote rows
        // used by G3 below, avoiding a second broad ODDS query.
        target_quote_rows: 0,
        target_matches_with_quotes: 0,
        target_prematch_1x2_rows: 0,
      };
    } catch (error) {
      oddsCoverage = {
        status: "UNAVAILABLE",
        owner_has_any_quotes: null,
        target_quote_rows: null,
        target_matches_with_quotes: null,
        target_prematch_1x2_rows: null,
        error_code: classifySafeD1Failure(error instanceof Error ? error.message : "UNKNOWN_ODDS_COVERAGE_ERROR"),
      };
    }
  }

  auditStage = "GLOBAL_ARCHIVE_HISTORY";
  let archiveRows: HistoricalMatchRow[] = [];
  let archiveHistoryReadStatus = sourceRowsTruncated ? "SKIPPED_SOURCE_ROWS_TRUNCATED" : "COMPLETE";
  let archiveHistoryReadError: string | null = null;
  if (!sourceRowsTruncated) {
    try {
      archiveRows = await readGlobalOwnerArchiveHistoryForBenchmark(mainDb, g3TargetRows);
    } catch (error) {
      const fallbackCode = getGlobalOwnerArchiveHistoryFallbackCode(error);
      if (!fallbackCode) throw error;
      // Preserve the full G3 audit using owner-verified rows only. The report
      // explicitly records the missing shared archive and all sample minima
      // remain unchanged; a fallback can never convert a BLOCKED gate to PASS.
      archiveHistoryReadStatus = "OWNER_HISTORY_ONLY_" + fallbackCode;
      archiveHistoryReadError = fallbackCode;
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
  const oddsArchiveQueries = !sourceRowsTruncated && oddsMatchCandidateTargets.length
    ? buildGlobalOwnerOddsArchiveMatchQueries(ownerId, oddsMatchCandidateTargets.map(target => ({
        kickoff_at: target.kickoff_at,
      })))
    : [];
  auditStage = "ODDS_ARCHIVE_MATCHES";
  const oddsArchiveRead = await readGlobalOwnerOddsArchiveMatches(oddsDb, oddsArchiveQueries);
  const oddsMatchLinks = resolveGlobalOwnerOddsArchiveLinks(
    oddsMatchCandidateTargets,
    oddsArchiveRead.rows,
    oddsArchiveRead.truncated,
  );
  const marketQueries = !sourceRowsTruncated && g3TargetRows.length
    ? buildGlobalOwnerMarketQuoteQueries(ownerId, g3TargetRows.map(row => ({
      id: String(row.id ?? ""),
      external_id: row.external_id ?? null,
      source: row.source ?? null,
      kickoff_at: row.kickoff_at ?? null,
      odds_match_ids: oddsMatchLinks.oddsMatchIdsByTarget.get(String(row.id ?? "")) ?? [],
    })))
    : [];
  auditStage = "OWNER_MARKET_QUOTES";
  const quoteRows: GlobalOwnerMarketQuoteRow[] =
    await readGlobalOwnerMarketQuoteRows(oddsDb, marketQueries);
  const marketEvidence = buildGlobalOwnerMarketProbabilities(quoteRows);
  if (oddsCoverage.status === "COMPLETE") {
    const matchesWithQuotes = new Set(quoteRows.map(row => String(row.match_id ?? "").trim()).filter(Boolean));
    oddsCoverage = {
      ...oddsCoverage,
      target_quote_rows: quoteRows.length,
      target_matches_with_quotes: matchesWithQuotes.size,
      target_prematch_1x2_rows: quoteRows.length,
    };
  }

  // Explicitly show whether the provider's 2026-11-16 non-UK archive
  // floor can cover the existing chronological 60/20/20 target split.
  // This is diagnostic only: it never changes the split or gate requirements.
  const chronologicallySortedG3Targets = [...g3TargetRows].sort((a, b) =>
    String(a.kickoff_at ?? "").localeCompare(String(b.kickoff_at ?? "")) ||
    String(a.id ?? "").localeCompare(String(b.id ?? "")),
  );
  const developmentEnd = Math.floor(chronologicallySortedG3Targets.length * 0.6);
  const validationEnd = Math.floor(chronologicallySortedG3Targets.length * 0.8);
  const oddsRelayArchiveFloor = "2026-11-16";
  // OddsPapi historical endpoint archive coverage begins on 2026-01-01.
  // Report its exact eligibility by chronological split before any provider
  // request is attempted; a target inside the archive is not proof of a quote.
  const oddsPapiArchiveFloor = "2026-01-01";
  const temporalSegment = (rows: GlobalOwnerHistoryInput[]) => {
    const dates = rows.map(row => String(row.kickoff_at ?? "").slice(0, 10))
      .filter(day => /^\d{4}-\d{2}-\d{2}$/.test(day))
      .sort();
    return {
      targets: rows.length,
      first_kickoff_day: dates[0] ?? null,
      last_kickoff_day: dates[dates.length - 1] ?? null,
      targets_on_or_after_oddsrelay_archive_floor: rows.filter(row =>
        String(row.kickoff_at ?? "").slice(0, 10) >= oddsRelayArchiveFloor,
      ).length,
      targets_before_oddsrelay_archive_floor: rows.filter(row =>
        String(row.kickoff_at ?? "").slice(0, 10) < oddsRelayArchiveFloor,
      ).length,
      ...summarizeGlobalOwnerArchiveFloorEligibility(rows, oddsPapiArchiveFloor),
    };
  };
  const g3OddsPapiDiscoveryBudget = summarizeGlobalG3DiscoveryBudget(
    g3TargetRows.map(row => ({
      id: String(row.id ?? ""),
      kickoff_at: String(row.kickoff_at ?? ""),
    })),
    ODDSPAPI_GLOBAL_G3_DISCOVERY_REQUEST_RESERVE,
  );
  const g3TemporalCoverage = {
    split: "chronological_60_20_20",
    oddsrelay_non_uk_archive_floor: oddsRelayArchiveFloor,
    oddspapi_historical_archive_floor: oddsPapiArchiveFloor,
    development: temporalSegment(chronologicallySortedG3Targets.slice(0, developmentEnd)),
    validation: temporalSegment(chronologicallySortedG3Targets.slice(developmentEnd, validationEnd)),
    untouched_holdout: temporalSegment(chronologicallySortedG3Targets.slice(validationEnd)),
  };

  const targetCompetitionCounts = new Map<string, { country: string; competition: string; targets: number; seasons: Map<string, number> }>();
  for (const row of g3TargetRows) {
    const country = String(row.country ?? "").trim() || "UNKNOWN";
    const competition = String(row.competition ?? "").trim() || "UNKNOWN";
    const key = JSON.stringify([country, competition]);
    const entry = targetCompetitionCounts.get(key) ?? {
      country,
      competition,
      targets: 0,
      seasons: new Map<string, number>(),
      kickoff_months: new Map<string, number>(),
    };
    entry.targets += 1;
    const kickoff = String(row.kickoff_at ?? "");
    const year = /^\d{4}/.test(kickoff) ? kickoff.slice(0,4) : "UNKNOWN";
    const month = /^\d{4}-\d{2}/.test(kickoff) ? kickoff.slice(0,7) : "UNKNOWN";
    entry.seasons.set(year, (entry.seasons.get(year) ?? 0) + 1);
    entry.kickoff_months.set(month, (entry.kickoff_months.get(month) ?? 0) + 1);
    targetCompetitionCounts.set(key, entry);
  }
  const g3TargetCompetitionCoverage = [...targetCompetitionCounts.values()]
    .map(entry => ({
      country: entry.country,
      competition: entry.competition,
      targets: entry.targets,
      kickoff_years: Object.fromEntries([...entry.seasons.entries()].sort(([a],[b])=>a.localeCompare(b))),
      kickoff_months: Object.fromEntries([...entry.kickoff_months.entries()].sort(([a],[b])=>a.localeCompare(b))),
    }))
    .sort((a,b)=>b.targets-a.targets || a.country.localeCompare(b.country) || a.competition.localeCompare(b.competition));

  auditStage = "G3_METRICS";
  const report = buildGlobalOwnerG3Report(ownerRows, {
    sourceRowsTruncated,
    archiveHistoryRows: archiveRows,
    marketProbabilitiesByFixture: marketEvidence.probabilitiesByFixture,
    marketCompleteTriplets: marketEvidence.complete_bookmaker_triplets,
  });

  await writeReport({
    status: "COMPLETE",
    generated_at: generatedAt,
    diagnostic_only: true,
    provider_requests_made: false,
    active_accounts_seen: 1,
    source_rows_fetched: ownerRows.length,
    source_rows_limit: GLOBAL_OWNER_G3_SOURCE_ROWS_HARD_LIMIT,
    source_rows_truncated: sourceRowsTruncated,
    shared_archive_history_rows_loaded: archiveRows.length,
    shared_archive_history_read_status: archiveHistoryReadStatus,
    shared_archive_history_read_error: archiveHistoryReadError,
    g3_eligible_owner_targets_for_market: g3TargetRows.length,
    tipsaudit_public_market_coverage: tipsAuditCoverage,
    oddspapi_import_progress: oddsPapiImportProgress,
    oddsrelay_import_progress: oddsRelayImportProgress,
    g3_target_competition_coverage: g3TargetCompetitionCoverage,
    g3_temporal_coverage: g3TemporalCoverage,
    g3_oddspapi_discovery_budget: g3OddsPapiDiscoveryBudget,
    owner_market_quote_rows_read: quoteRows.length,
    owner_market_quote_rows_linked_by_odds_match_metadata: quoteRows.filter(row => Number(row.matched_via_odds_match_metadata ?? 0) === 1).length,
    owner_market_quote_rows_linked_by_provider_fixture_id: quoteRows.filter(row => Number(row.matched_via_provider_fixture_id ?? 0) === 1).length,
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
    owner_has_any_saved_market_quotes: oddsCoverage.owner_has_any_quotes,
    owner_market_quote_coverage: {
      status: oddsCoverage.status,
      owner_has_any_quotes: oddsCoverage.owner_has_any_quotes,
      g3_target_quote_rows: oddsCoverage.target_quote_rows,
      g3_target_matches_with_quotes: oddsCoverage.target_matches_with_quotes,
      g3_target_prematch_1x2_rows: oddsCoverage.target_prematch_1x2_rows,
      error_code: oddsCoverage.error_code,
    },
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
    report: sanitizedReport(report),
  });
}

function classifySafeD1Failure(message: string): string {
  const httpStatus = message.match(/CLOUDFLARE_D1_HTTP_([0-9]+)/)?.[1];
  if (httpStatus) return "CLOUDFLARE_D1_HTTP_" + httpStatus;
  const apiCode = message.match(/CLOUDFLARE_D1_API_ERROR_([0-9]+)/)?.[1];
  if (apiCode) return "CLOUDFLARE_D1_API_ERROR_" + apiCode;
  if (/CLOUDFLARE_D1_API_ERROR/.test(message)) return "CLOUDFLARE_D1_API_ERROR";
  if (/D1_BATCH_RESULT_COUNT_MISMATCH/.test(message)) return "D1_BATCH_RESULT_COUNT_MISMATCH";
  if (/D1_SINGLE_QUERY_FAILED|D1_BATCH_ITEM_FAILED/.test(message)) {
    if (/D1_ERROR.*7429|DB overloaded|overloaded/i.test(message)) return "D1_OVERLOADED";
    if (/syntax error|near \"|no such (table|column|index)/i.test(message)) return "D1_SQL_SCHEMA_OR_SYNTAX_ERROR";
    if (/too many SQL variables|too many variables/i.test(message)) return "D1_BIND_LIMIT";
    if (/timeout|timed out|interrupted/i.test(message)) return "D1_QUERY_TIMEOUT";
    return "D1_BATCH_ITEM_FAILED";
  }
  if (/EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED/.test(message)) return "GLOBAL_ARCHIVE_HISTORY_BATCH_FAILED";
  return message.split(":")[0].slice(0, 80);
}

main().catch(async error => {
  const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
  const safeDetail = message.match(/CLOUDFLARE_D1_HTTP_[0-9]+(?:_CODE_[0-9]+)?(?:_DETAIL_[A-Za-z0-9 _.,:;()/-]+)?/)?.[0] ?? "";
  await writeReport({
    status: "ERROR",
    stage: auditStage,
    error_code: classifySafeD1Failure(message),
    ...(safeDetail ? { error_detail: safeDetail.slice(0, 260) } : {}),
    diagnostic_only: true,
    production_coupon_gate: "NOT_APPROVED_REQUIRES_G3_AND_G4_AND_G6",
  });
  process.exitCode = 1;
});
