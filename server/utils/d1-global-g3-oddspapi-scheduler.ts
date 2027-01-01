import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";
import { isOddsPapiKeyConfigured } from "./d1-oddspapi";
import { runGlobalG3HistoryAction } from "../routes/api/d1/scan/global-g3-oddspapi-history.post";

interface G3ImportProgress {
  ok?: boolean;
  key_configured?: boolean;
  status?: string;
  phase?: string;
  targets?: number;
  discovery_windows_total?: number;
  discovery_windows_queried?: number;
  tournaments_total?: number;
  tournaments_queried?: number;
  historical_fixtures_total?: number;
  historical_fixtures_queried?: number;
  historical_odds_requests?: number;
  quotes_saved?: number;
  provider_errors?: number;
  error?: string;
  message?: string;
}

export type G3ScheduledImportAction = "initialize" | "step" | null;

/** Cloudflare may normalize a cron expression; scheduledTime is the canonical slot. */
export function isGlobalG3ImportCronSlot(scheduledTime: number): boolean {
  if (!Number.isSafeInteger(scheduledTime) || scheduledTime <= 0) return false;
  const minute = new Date(scheduledTime).getUTCMinutes();
  return minute === 0 || minute === 30;
}

/**
 * Run the unmetered historical-odds backfill every five minutes on UTC
 * minute slots 2,7,12,... . The 15-minute result/archive jobs use minute 10
 * modulo 15, so these slots do not overlap. One step is capped at 18 calls
 * with a 3.2-second per-key delay (~55 seconds), safely below the five-minute
 * interval and the 15-minute Cron wall-time limit.
 */
export function isGlobalG3OddsPapiHistoryCronSlot(scheduledTime: number): boolean {
  if (!Number.isSafeInteger(scheduledTime) || scheduledTime <= 0) return false;
  const minute = new Date(scheduledTime).getUTCMinutes();
  return minute % 5 === 2;
}

const SCHEDULER_STATE_PREFIX = "oddspapi_g3_scheduler_v1:";

export function getGlobalG3SchedulerStateDataset(ownerId: string): string {
  return SCHEDULER_STATE_PREFIX + ownerId;
}

/** OddsPapi documents the free-plan quota reset at 00:00 UTC on day one. */
export function getNextGlobalG3FreeQuotaResetAt(now: number | Date = Date.now()): string {
  const date = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(date.getTime())) throw new Error("GLOBAL_G3_INVALID_QUOTA_RESET_DATE");
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1, 0, 0, 0, 0)).toISOString();
}

export function shouldDeferGlobalG3UntilQuotaReset(
  state: Record<string, unknown> | null,
  now = Date.now(),
): boolean {
  if (!state || state["status"] !== "deferred" ||
      state["reason"] !== "ODDSPAPI_REQUEST_QUOTA_EXHAUSTED_WAITING_FOR_RESET") return false;
  const resumeAt = Date.parse(String(state["resume_at"] ?? ""));
  return Number.isFinite(resumeAt) && resumeAt > now;
}

/** A transient provider failure must not trigger an initialize/step loop every five minutes. */
export function shouldDeferGlobalG3ScheduledRetry(
  state: Record<string, unknown> | null,
  now = Date.now(),
): boolean {
  if (!state || state["status"] !== "retry_wait" ||
      state["reason"] !== "ODDSPAPI_TRANSIENT_PROVIDER_ERROR") return false;
  const resumeAt = Date.parse(String(state["resume_at"] ?? ""));
  return Number.isFinite(resumeAt) && resumeAt > now;
}

/** Convert only known transient HTTP/rate-limit failures into a bounded retry time. */
export function getGlobalG3ScheduledRetryAt(
  reason: unknown,
  now = Date.now(),
): string | null {
  const detail = String(reason ?? "");
  const historicalRateLimit = detail.match(/ODDSPAPI_HISTORICAL_RATE_LIMITED_RETRY_MS_(\d+)/);
  if (historicalRateLimit) {
    const retryMs = Number(historicalRateLimit[1]);
    if (Number.isSafeInteger(retryMs) && retryMs >= 0) {
      return new Date(now + Math.max(3_200, retryMs) + 1_000).toISOString();
    }
  }
  if (/ODDSPAPI_(?:HISTORICAL_)?HTTP_(?:429|5\d\d)\b/.test(detail) ||
      /ODDSPAPI_(?:NETWORK|FETCH)_FAILED|ODDSPAPI_TIMEOUT/.test(detail) ||
      /fetch failed|network error|network request failed|timed out|timeout/i.test(detail)) {
    return new Date(now + 5 * 60 * 1000).toISOString();
  }
  return null;
}

const GLOBAL_G3_MARKET_CATALOGUE_RETRY_DELAY_MS = 24 * 60 * 60 * 1000;
const GLOBAL_G3_MARKET_CATALOGUE_SELECTOR_VERSION = "zero-handicap-fulltime-1x2-v1";

/** A stable market-catalogue mismatch is retried at most daily to protect the provider's monthly free quota. */
export function getGlobalG3MarketCatalogueRetryAt(
  state: Record<string, unknown> | null,
  now = Date.now(),
): string | null {
  if (!state || state["status"] !== "blocked" ||
      state["reason"] !== "ODDSPAPI_FULL_TIME_1X2_MARKET_UNAVAILABLE" ||
      state["market_catalogue_version"] !== GLOBAL_G3_MARKET_CATALOGUE_SELECTOR_VERSION) return null;
  const updatedAt = Date.parse(String(state["updated_at"] ?? ""));
  if (!Number.isFinite(updatedAt)) return null;
  const retryAt = updatedAt + GLOBAL_G3_MARKET_CATALOGUE_RETRY_DELAY_MS;
  return retryAt > now ? new Date(retryAt).toISOString() : null;
}

/** Persist a secret-free execution trace separately from the resumable import plan. */
export async function saveGlobalG3SchedulerState(
  db: D1DatabaseBinding,
  ownerId: string,
  state: Record<string, unknown>,
): Promise<void> {
  const updatedAt = new Date().toISOString();
  const status = String(state["status"] ?? "unknown").slice(0, 40);
  const payload = {
    status,
    action: String(state["action"] ?? "").slice(0, 20) || null,
    phase: String(state["phase"] ?? "").slice(0, 20) || null,
    reason: String(state["reason"] ?? "").slice(0, 120) || null,
    targets: Number(state["targets"] ?? 0),
    discovery_windows_queried: Number(state["discovery_windows_queried"] ?? state["tournaments_queried"] ?? 0),
    discovery_windows_total: Number(state["discovery_windows_total"] ?? state["tournaments_total"] ?? 0),
    // Keep the old fields for clients/checkpoints still displaying the legacy labels.
    tournaments_queried: Number(state["tournaments_queried"] ?? state["discovery_windows_queried"] ?? 0),
    tournaments_total: Number(state["tournaments_total"] ?? state["discovery_windows_total"] ?? 0),
    historical_fixtures_queried: Number(state["historical_fixtures_queried"] ?? 0),
    historical_odds_requests: Number(state["historical_odds_requests"] ?? 0),
    historical_fixtures_total: Number(state["historical_fixtures_total"] ?? 0),
    quotes_saved: Number(state["quotes_saved"] ?? 0),
    provider_errors: Number(state["provider_errors"] ?? 0),
    resume_at: String(state["resume_at"] ?? "").trim() || null,
    market_catalogue_version: String(state["market_catalogue_version"] ?? "").trim().slice(0, 80) || null,
    updated_at: updatedAt,
  };
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
    "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
    "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
    "status=excluded.status,updated_at=excluded.updated_at",
  ).bind(
    getGlobalG3SchedulerStateDataset(ownerId),
    JSON.stringify(payload),
    payload.quotes_saved,
    payload.targets,
    status,
    updatedAt,
  ).run();
  if (!result.success) throw new Error("GLOBAL_G3_SCHEDULER_STATE_SAVE_FAILED");
}

/** Keep the historical importer bounded: one persisted API step per five-minute history slot. */
export function isGlobalG3OddsPapiQuotaExhausted(value: unknown): boolean {
  const reason = String(value ?? "");
  return reason.includes("ODDSPAPI_REQUEST_COUNT_EXCEEDS_LIMIT") ||
    reason.includes("REQUEST_LIMIT_EXCEEDED") ||
    reason.includes("ODDSPAPI_MONTHLY_BUDGET_EXHAUSTED");
}

export function resolveGlobalG3ScheduledFailureReason(
  progress: Pick<G3ImportProgress, "error" | "message">,
): string {
  return String(
    progress.message && (!progress.error || progress.error === "ODDSPAPI_G3_IMPORT_FAILED")
      ? progress.message
      : progress.error ?? progress.message ?? "ODDSPAPI_G3_STEP_FAILED",
  ).slice(0, 120);
}

export function selectGlobalG3ScheduledImportAction(
  progress: G3ImportProgress,
): G3ScheduledImportAction {
  if (progress.key_configured !== true || progress.ok === false) return null;
  if (progress.phase === "complete" || progress.status === "complete") return null;
  if (progress.phase === "not_started" ||
      progress.status === "not_started" ||
      progress.status === "invalid_state" ||
      progress.status === "failed") return "initialize";
  if (progress.phase === "discover" || progress.phase === "import") return "step";
  return null;
}

function readProgress(response: Response): Promise<G3ImportProgress> {
  return response.json().then((value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? value as G3ImportProgress
      : { ok: false, error: "ODDSPAPI_G3_INVALID_PROGRESS_RESPONSE" },
  );
}

/**
 * Advance the existing owner-scoped OddsPapi importer without a browser session.
 * The Worker must have the secret, OddsPapi must confirm a FREE plan in the
 * import initializer, and D1 must contain exactly one enabled owner. This job
 * writes only immutable provider odds; it never creates predictions/coupons.
 */
export async function runD1ScheduledGlobalG3OddsPapiStep(
  env: D1WorkerEnv,
): Promise<Record<string, unknown>> {
  const db = env.DB;
  const oddsDb = env.ODDS;
  const apiKey = env.ODDSPAPI_API_KEY ?? "";
  if (!db || !oddsDb) return { status: "skipped", reason: "D1_BINDING_UNAVAILABLE" };
  if (!isOddsPapiKeyConfigured(apiKey)) return { status: "skipped", reason: "ODDSPAPI_API_KEY_NOT_CONFIGURED" };

  let activeOwnerId = "";
  const record = async (state: Record<string, unknown>) => {
    if (!activeOwnerId) return;
    try {
      await saveGlobalG3SchedulerState(db, activeOwnerId, state);
    } catch (error) {
      console.error(
        "[moneyball-global-g3-scheduler-state]",
        error instanceof Error ? error.message.slice(0, 100) : "STATE_SAVE_FAILED",
      );
    }
  };

  try {
    const owners = await db.prepare(
      "SELECT id FROM app_users WHERE disabled=0 ORDER BY id ASC LIMIT 2",
    ).all<{ id: string }>();
    const activeOwners = owners.results ?? [];
    if (activeOwners.length !== 1 || !activeOwners[0]?.id) {
      return {
        status: "skipped",
        reason: activeOwners.length === 0 ? "NO_ACTIVE_OWNER" : "SINGLE_OWNER_SAFETY_GUARD",
        active_owners_seen: activeOwners.length,
      };
    }

    const ownerId = activeOwners[0].id;
    activeOwnerId = ownerId;
    const savedSchedulerState = await db.prepare(
      "SELECT last_id FROM moneyball_import_state WHERE dataset=? LIMIT 1",
    ).bind(getGlobalG3SchedulerStateDataset(ownerId)).first<{ last_id: string | null }>();
    let priorState: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(String(savedSchedulerState?.last_id ?? "null"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        priorState = parsed as Record<string, unknown>;
      }
    } catch {
      priorState = null;
    }
    const now = Date.now();
    if (shouldDeferGlobalG3UntilQuotaReset(priorState, now)) {
      return {
        status: "deferred",
        action: "initialize",
        phase: "not_started",
        reason: "ODDSPAPI_REQUEST_QUOTA_EXHAUSTED_WAITING_FOR_RESET",
        resume_at: priorState?.["resume_at"],
      };
    }
    const marketCatalogueRetryAt = getGlobalG3MarketCatalogueRetryAt(priorState, now);
    if (marketCatalogueRetryAt) {
      return {
        status: "retry_wait",
        action: "initialize",
        phase: "not_started",
        reason: "ODDSPAPI_MARKET_CATALOGUE_RETRY_COOLDOWN",
        resume_at: marketCatalogueRetryAt,
      };
    }
    if (shouldDeferGlobalG3ScheduledRetry(priorState, now)) {
      return {
        status: "retry_wait",
        action: priorState?.["action"] ?? null,
        phase: priorState?.["phase"] ?? "unknown",
        reason: "ODDSPAPI_TRANSIENT_PROVIDER_ERROR",
        resume_at: priorState?.["resume_at"],
      };
    }
    await record({ status: "running", phase: "status_read" });
    const statusResponse = await runGlobalG3HistoryAction(db, oddsDb, ownerId, apiKey, "status");
    const progress = await readProgress(statusResponse);
    if (!statusResponse.ok || progress.ok !== true) {
      const blocked = {
        status: "blocked",
        phase: progress.phase ?? "unknown",
        reason: String(progress.error ?? "ODDSPAPI_G3_STATUS_FAILED").slice(0, 100),
      };
      await record(blocked);
      return blocked;
    }
    const action = selectGlobalG3ScheduledImportAction(progress);
    if (!action) {
      const unchanged = {
        status: progress.phase === "complete" ? "complete" : "skipped",
        phase: progress.phase ?? "unknown",
        reason: progress.key_configured === true ? "NO_SCHEDULED_STEP_REQUIRED" : "KEY_NOT_CONFIGURED",
        targets: Number(progress.targets ?? 0),
        discovery_windows_queried: Number(progress.discovery_windows_queried ?? progress.tournaments_queried ?? 0),
        discovery_windows_total: Number(progress.discovery_windows_total ?? progress.tournaments_total ?? 0),
        tournaments_queried: Number(progress.tournaments_queried ?? 0),
        tournaments_total: Number(progress.tournaments_total ?? 0),
        historical_fixtures_queried: Number(progress.historical_fixtures_queried ?? 0),
        historical_odds_requests: Number(progress.historical_odds_requests ?? 0),
        historical_fixtures_total: Number(progress.historical_fixtures_total ?? 0),
        quotes_saved: Number(progress.quotes_saved ?? 0),
        provider_errors: Number(progress.provider_errors ?? 0),
      };
      await record(unchanged);
      return unchanged;
    }

    const stepResponse = await runGlobalG3HistoryAction(db, oddsDb, ownerId, apiKey, action);
    const step = await readProgress(stepResponse);
    if (!stepResponse.ok || step.ok !== true) {
      const failureReason = resolveGlobalG3ScheduledFailureReason(step);
      if (isGlobalG3OddsPapiQuotaExhausted(failureReason)) {
        const deferred = {
          status: "deferred",
          action,
          phase: step.phase ?? progress.phase ?? "not_started",
          reason: "ODDSPAPI_REQUEST_QUOTA_EXHAUSTED_WAITING_FOR_RESET",
          resume_at: getNextGlobalG3FreeQuotaResetAt(),
        };
        await record(deferred);
        return deferred;
      }
      const retryAt = getGlobalG3ScheduledRetryAt(failureReason);
      if (retryAt) {
        const retryWait = {
          status: "retry_wait",
          action,
          phase: step.phase ?? progress.phase ?? "unknown",
          reason: "ODDSPAPI_TRANSIENT_PROVIDER_ERROR",
          resume_at: retryAt,
        };
        await record(retryWait);
        return retryWait;
      }
      const blocked = {
        status: "blocked",
        action,
        phase: step.phase ?? progress.phase ?? "unknown",
        reason: failureReason,
        ...(failureReason === "ODDSPAPI_FULL_TIME_1X2_MARKET_UNAVAILABLE"
          ? { market_catalogue_version: GLOBAL_G3_MARKET_CATALOGUE_SELECTOR_VERSION }
          : {}),
      };
      await record(blocked);
      return blocked;
    }
    const completed = {
      status: step.phase === "complete" ? "complete" : "progress",
      action,
      phase: step.phase ?? "unknown",
      targets: Number(step.targets ?? 0),
      discovery_windows_queried: Number(step.discovery_windows_queried ?? step.tournaments_queried ?? 0),
      discovery_windows_total: Number(step.discovery_windows_total ?? step.tournaments_total ?? 0),
      tournaments_queried: Number(step.tournaments_queried ?? 0),
      tournaments_total: Number(step.tournaments_total ?? 0),
      historical_fixtures_queried: Number(step.historical_fixtures_queried ?? 0),
      historical_odds_requests: Number(step.historical_odds_requests ?? 0),
      historical_fixtures_total: Number(step.historical_fixtures_total ?? 0),
      quotes_saved: Number(step.quotes_saved ?? 0),
      provider_errors: Number(step.provider_errors ?? 0),
    };
    await record(completed);
    return completed;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "ODDSPAPI_G3_SCHEDULED_STEP_FAILED";
    const failed = { status: "failed", reason: detail.slice(0, 100) };
    await record(failed);
    console.error("[moneyball-global-g3-oddspapi-scheduled]", detail.slice(0, 180));
    return failed;
  }
}
