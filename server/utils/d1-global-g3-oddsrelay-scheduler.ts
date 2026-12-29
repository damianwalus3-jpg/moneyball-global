import type { D1WorkerEnv } from "./d1-auth";
import { advanceOddsRelayG3Import } from "./d1-global-g3-oddsrelay";

export const ODDSRELAY_G3_SCHEDULER_DATASET_PREFIX = "oddsrelay_g3_scheduler_v1:";

type OddsRelaySchedulerTelemetry = Record<string, unknown>;

function safeSchedulerReason(value: unknown): string | null {
  const raw = String(value ?? "").trim().toUpperCase();
  if (!raw) return null;
  return /^[A-Z0-9_:-]{1,120}$/.test(raw) ? raw : "ODDSRELAY_SCHEDULED_STEP_FAILED";
}

/** Persist only aggregate cron state; never store the serialized import plan. */
export async function saveOddsRelayG3SchedulerTelemetry(
  db: D1WorkerEnv["DB"] extends infer T ? NonNullable<T> : never,
  ownerId: string,
  telemetry: OddsRelaySchedulerTelemetry,
): Promise<void> {
  const now = new Date().toISOString();
  const dataset = ODDSRELAY_G3_SCHEDULER_DATASET_PREFIX + ownerId;
  const payload = {
    status: safeSchedulerReason(telemetry["status"]) ?? "UNKNOWN",
    phase: safeSchedulerReason(telemetry["phase"]),
    reason: safeSchedulerReason(telemetry["reason"]),
    scheduled_at: typeof telemetry["scheduled_at"] === "string" ? telemetry["scheduled_at"] : null,
    last_run_at: now,
    jobs_total: Math.max(0, Number(telemetry["jobs_total"] ?? 0) || 0),
    jobs_completed: Math.max(0, Number(telemetry["jobs_completed"] ?? 0) || 0),
    global_fallback_jobs_total: Math.max(0, Number(telemetry["global_fallback_jobs_total"] ?? 0) || 0),
    global_fallback_jobs_completed: Math.max(0, Number(telemetry["global_fallback_jobs_completed"] ?? 0) || 0),
    targets_total: Math.max(0, Number(telemetry["targets_total"] ?? 0) || 0),
    targets_with_sport_keys: Math.max(0, Number(telemetry["targets_with_sport_keys"] ?? 0) || 0),
    global_fallback_targets_mapped: Math.max(0, Number(telemetry["global_fallback_targets_mapped"] ?? 0) || 0),
    quotes_saved_total: Math.max(0, Number(telemetry["quotes_saved_total"] ?? 0) || 0),
    complete_bookmaker_triplets: Math.max(0, Number(telemetry["complete_bookmaker_triplets"] ?? 0) || 0),
    tokens_spent: Math.max(0, Number(telemetry["tokens_spent"] ?? 0) || 0),
    tokens_remaining: telemetry["tokens_remaining"] == null
      ? null
      : Math.max(0, Number(telemetry["tokens_remaining"]) || 0),
  };
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
      "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows,status=excluded.status,updated_at=excluded.updated_at",
  ).bind(dataset, JSON.stringify(payload), payload.quotes_saved_total, payload.jobs_total, payload.status, now).run();
  if (!result.success) throw new Error("ODDSRELAY_SCHEDULER_TELEMETRY_WRITE_FAILED");
}

/** Safe projection for /api/d1/health. */
export function summarizeOddsRelayG3SchedulerTelemetry(
  row: { last_id: string | null; updated_at: string | null } | null,
): Record<string, unknown> {
  if (!row?.last_id) return { status: "not_recorded", last_run_at: null };
  let value: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(row.last_id);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      value = parsed as Record<string, unknown>;
    }
  } catch {
    return { status: "invalid_state", last_run_at: row.updated_at };
  }
  const number = (key: string) => {
    const n = Number(value[key] ?? 0);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  return {
    status: safeSchedulerReason(value["status"])?.toLowerCase() ?? "unknown",
    phase: safeSchedulerReason(value["phase"])?.toLowerCase() ?? null,
    reason: safeSchedulerReason(value["reason"]),
    scheduled_at: typeof value["scheduled_at"] === "string" ? value["scheduled_at"] : null,
    last_run_at: typeof value["last_run_at"] === "string" ? value["last_run_at"] : row.updated_at,
    jobs_total: number("jobs_total"),
    jobs_completed: number("jobs_completed"),
    global_fallback_jobs_total: number("global_fallback_jobs_total"),
    global_fallback_jobs_completed: number("global_fallback_jobs_completed"),
    targets_total: number("targets_total"),
    targets_with_sport_keys: number("targets_with_sport_keys"),
    global_fallback_targets_mapped: number("global_fallback_targets_mapped"),
    quotes_saved_total: number("quotes_saved_total"),
    complete_bookmaker_triplets: number("complete_bookmaker_triplets"),
    tokens_spent: number("tokens_spent"),
    tokens_remaining: value["tokens_remaining"] == null ? null : number("tokens_remaining"),
  };
}


/**
 * OddsRelay alone can use every existing quarter-hour Worker event. Its
 * per-owner D1 lease, 1,000-token step cap and 2,500-token reserve prevent
 * concurrent/oversized paid work. This helper is intentionally separate from
 * the half-hour GLOBAL live-odds/OddsPapi slot predicate.
 */
export function isGlobalG3OddsRelayCronSlot(scheduledTime: number): boolean {
  if (!Number.isSafeInteger(scheduledTime) || scheduledTime <= 0) return false;
  const minute = new Date(scheduledTime).getUTCMinutes();
  return minute === 0 || minute === 15 || minute === 30 || minute === 45;
}

/**
 * One bounded, resumable historical closing-price step per GLOBAL half-hour
 * slot. Keep the single-owner guard consistent with the production coupons
 * and results schedulers; never select an arbitrary account.
 */
export async function runD1ScheduledGlobalG3OddsRelayStep(
  env: D1WorkerEnv,
  scheduledTime?: number,
): Promise<Record<string, unknown>> {
  const db = env.DB;
  const oddsDb = env.ODDS;
  const apiKey = String(env.ODDSRELAY_API_KEY ?? "").trim();
  if (!db || !oddsDb) return { status: "skipped", reason: "D1_BINDING_UNAVAILABLE" };
  if (!apiKey) return { status: "skipped", reason: "ODDSRELAY_API_KEY_NOT_CONFIGURED" };

  let ownerId: string | null = null;
  const persist = async (value: Record<string, unknown>) => {
    if (!ownerId) return;
    try {
      await saveOddsRelayG3SchedulerTelemetry(db, ownerId, {
        ...value,
        scheduled_at: Number.isSafeInteger(scheduledTime) && Number(scheduledTime) > 0
          ? new Date(Number(scheduledTime)).toISOString()
          : null,
      });
    } catch (error) {
      console.error(
        "[moneyball-global-g3-oddsrelay-scheduler-telemetry] write_failed",
        error instanceof Error ? safeSchedulerReason(error.message) : "TELEMETRY_WRITE_FAILED",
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
    ownerId = activeOwners[0].id;

    const progress = await advanceOddsRelayG3Import(
      db,
      oddsDb,
      ownerId,
      apiKey,
    );
    const result = {
      status: progress["status"] === "complete" ? "complete"
        : progress["status"] === "busy" ? "busy"
        : progress["ok"] === true ? "progress" : "blocked",
      phase: progress["phase"] ?? "unknown",
      reason: progress["last_step_reason"] ?? progress["error"] ?? null,
      jobs_total: Number(progress["jobs_total"] ?? 0),
      jobs_completed: Number(progress["jobs_completed"] ?? 0),
      global_fallback_jobs_total: Number(progress["global_fallback_jobs_total"] ?? 0),
      global_fallback_jobs_completed: Number(progress["global_fallback_jobs_completed"] ?? 0),
      global_fallback_targets_total: Number(progress["global_fallback_targets_total"] ?? 0),
      global_fallback_targets_mapped: Number(progress["global_fallback_targets_mapped"] ?? 0),
      global_fallback_events_seen: Number(progress["global_fallback_events_seen"] ?? 0),
      targets_total: Number(progress["targets_total"] ?? 0),
      targets_with_sport_keys: Number(progress["targets_with_sport_keys"] ?? 0),
      validation_targets_in_archive: Number(progress["validation_targets_in_archive"] ?? 0),
      holdout_targets_in_archive: Number(progress["holdout_targets_in_archive"] ?? 0),
      discovery_events_seen: Number(progress["discovery_events_seen"] ?? 0),
      discovery_target_links: Number(progress["discovery_target_links"] ?? 0),
      quotes_saved_total: Number(progress["quotes_saved_total"] ?? 0),
      complete_bookmaker_triplets: Number(progress["complete_bookmaker_triplets"] ?? 0),
      tokens_spent: Number(progress["tokens_spent"] ?? 0),
      tokens_remaining: progress["tokens_remaining"] ?? null,
    };
    await persist(result);
    return result;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "ODDSRELAY_G3_SCHEDULED_STEP_FAILED";
    console.error("[moneyball-global-g3-oddsrelay-scheduled] failed", safeSchedulerReason(reason));
    const failed = { status: "failed", reason: safeSchedulerReason(reason) ?? "ODDSRELAY_G3_SCHEDULED_STEP_FAILED" };
    await persist(failed);
    return failed;
  }
}
