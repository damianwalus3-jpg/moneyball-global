import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";
import { runGlobalG3FiveDollarHistoryAction } from "../routes/api/d1/scan/global-g3-fivedollar-history.post";

interface ImportProgress {
  ok?: boolean;
  key_configured?: boolean;
  status?: string;
  phase?: string;
  error?: string;
  message?: string;
  targets?: number;
  pages_queried?: number;
  pages_total?: number;
  provider_fixtures_seen?: number;
  matched_targets?: number;
  historical_fixtures_queried?: number;
  historical_fixtures_total?: number;
  quotes_saved?: number;
}

export type FiveDollarScheduledImportAction = "initialize" | "step" | null;

export interface FiveDollarSchedulerDiagnostic {
  status: "initialized" | "progress" | "complete" | "blocked" | "skipped" | "failed";
  action?: "initialize" | "step";
  phase?: string;
  reason?: string;
  active_owners_seen?: number;
  targets?: number;
  pages_queried?: number;
  pages_total?: number;
  provider_fixtures_seen?: number;
  matched_targets?: number;
  historical_fixtures_queried?: number;
  historical_fixtures_total?: number;
  quotes_saved?: number;
  updated_at?: string;
}

const SCHEDULER_STATE_PREFIX = "fivedollar_community_g3_scheduler_v1:";

export function getFiveDollarSchedulerStateDataset(ownerId: string): string {
  return SCHEDULER_STATE_PREFIX + ownerId;
}

/** Start the owner's requested import once, then resume one bounded step per cron slot. */
export function selectFiveDollarScheduledImportAction(
  progress: ImportProgress,
): FiveDollarScheduledImportAction {
  if (progress.key_configured !== true || progress.ok === false) return null;
  if (progress.phase === "complete" || progress.status === "complete") return null;
  if (progress.status === "failed") return null;
  if (progress.phase === "not_started" ||
      progress.status === "not_started" ||
      progress.status === "invalid_state") return "initialize";
  if (progress.status === "active" ||
      progress.phase === "discover" ||
      progress.phase === "import") return "step";
  return null;
}

function safeCode(value: unknown): string | undefined {
  const code = String(value ?? "").trim();
  return /^[A-Z0-9_]{1,120}$/.test(code) ? code : undefined;
}

function safeStatus(value: unknown): FiveDollarSchedulerDiagnostic["status"] {
  const status = String(value ?? "");
  return ["initialized", "progress", "complete", "blocked", "skipped", "failed"].includes(status)
    ? status as FiveDollarSchedulerDiagnostic["status"]
    : "failed";
}

/**
 * Persist only aggregate, redacted scheduler diagnostics. No owner ID, API key,
 * provider payload, team names, or raw exception text is stored in this record.
 */
export async function saveFiveDollarSchedulerDiagnostic(
  db: D1DatabaseBinding,
  ownerId: string,
  input: Omit<FiveDollarSchedulerDiagnostic, "updated_at">,
): Promise<void> {
  const updatedAt = new Date().toISOString();
  const action = input.action;
  const phase = input.phase ? String(input.phase).slice(0, 24) : undefined;
  const reason = safeCode(input.reason);
  const payload: FiveDollarSchedulerDiagnostic = {
    status: safeStatus(input.status),
    ...(action ? { action } : {}),
    ...(phase ? { phase } : {}),
    ...(reason ? { reason } : {}),
    ...(Number.isFinite(input.active_owners_seen) ? { active_owners_seen: Number(input.active_owners_seen) } : {}),
    ...(Number.isFinite(input.targets) ? { targets: Number(input.targets) } : {}),
    ...(Number.isFinite(input.pages_queried) ? { pages_queried: Number(input.pages_queried) } : {}),
    ...(Number.isFinite(input.pages_total) ? { pages_total: Number(input.pages_total) } : {}),
    ...(Number.isFinite(input.provider_fixtures_seen) ? { provider_fixtures_seen: Number(input.provider_fixtures_seen) } : {}),
    ...(Number.isFinite(input.matched_targets) ? { matched_targets: Number(input.matched_targets) } : {}),
    ...(Number.isFinite(input.historical_fixtures_queried) ? { historical_fixtures_queried: Number(input.historical_fixtures_queried) } : {}),
    ...(Number.isFinite(input.historical_fixtures_total) ? { historical_fixtures_total: Number(input.historical_fixtures_total) } : {}),
    ...(Number.isFinite(input.quotes_saved) ? { quotes_saved: Number(input.quotes_saved) } : {}),
    updated_at: updatedAt,
  };
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
      "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows,status=excluded.status," +
      "updated_at=excluded.updated_at",
  ).bind(
    getFiveDollarSchedulerStateDataset(ownerId),
    JSON.stringify(payload),
    payload.quotes_saved ?? 0,
    payload.targets ?? 0,
    payload.status,
    updatedAt,
  ).run();
  if (!result.success) throw new Error("FIVEDOLLAR_G3_SCHEDULER_DIAGNOSTIC_SAVE_FAILED");
}

async function persistDiagnostic(
  db: D1DatabaseBinding,
  ownerId: string,
  value: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    await saveFiveDollarSchedulerDiagnostic(db, ownerId, {
      status: safeStatus(value["status"]),
      ...(value["action"] === "initialize" || value["action"] === "step" ? { action: value["action"] } : {}),
      ...(typeof value["phase"] === "string" ? { phase: value["phase"] } : {}),
      ...(typeof value["reason"] === "string" && safeCode(value["reason"]) ? { reason: value["reason"] } : {}),
      ...(typeof value["active_owners_seen"] === "number" ? { active_owners_seen: value["active_owners_seen"] } : {}),
      ...(typeof value["targets"] === "number" ? { targets: value["targets"] } : {}),
      ...(typeof value["pages_queried"] === "number" ? { pages_queried: value["pages_queried"] } : {}),
      ...(typeof value["pages_total"] === "number" ? { pages_total: value["pages_total"] } : {}),
      ...(typeof value["provider_fixtures_seen"] === "number" ? { provider_fixtures_seen: value["provider_fixtures_seen"] } : {}),
      ...(typeof value["matched_targets"] === "number" ? { matched_targets: value["matched_targets"] } : {}),
      ...(typeof value["historical_fixtures_queried"] === "number" ? { historical_fixtures_queried: value["historical_fixtures_queried"] } : {}),
      ...(typeof value["historical_fixtures_total"] === "number" ? { historical_fixtures_total: value["historical_fixtures_total"] } : {}),
      ...(typeof value["quotes_saved"] === "number" ? { quotes_saved: value["quotes_saved"] } : {}),
    });
  } catch {
    // Diagnostic persistence is best-effort; do not fail or repeat an odds-import step.
    console.warn("[moneyball-global-g3-fivedollar-scheduled] diagnostic persistence failed");
  }
  return value;
}

async function readProgress(response: Response): Promise<ImportProgress> {
  const value: unknown = await response.json().catch(() => null);
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as ImportProgress
    : { ok: false, error: "FIVEDOLLAR_G3_INVALID_PROGRESS_RESPONSE" };
}

/**
 * One bounded Egypt Community import step on the GLOBAL 15-minute slots.
 * Uses only the owner's configured Worker secret and never writes model results,
 * coupons, settlements, wallet entries or EUROPA data.
 */
export async function runD1ScheduledGlobalG3FiveDollarStep(
  env: D1WorkerEnv,
): Promise<Record<string, unknown>> {
  const db = env.DB;
  const oddsDb = env.ODDS;
  const apiKey = env.FIVEDOLLARFOOTBALL_API_KEY ?? "";
  if (!db || !oddsDb) return { status: "skipped", reason: "D1_BINDING_UNAVAILABLE" };
  if (!apiKey.trim()) return { status: "skipped", reason: "FIVEDOLLAR_API_KEY_NOT_CONFIGURED" };

  let ownerId = "";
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
    const statusResponse = await runGlobalG3FiveDollarHistoryAction(
      db, oddsDb, ownerId, apiKey, "status",
    );
    const status = await readProgress(statusResponse);
    if (!statusResponse.ok || status.ok !== true) {
      return await persistDiagnostic(db, ownerId, {
        status: "blocked",
        phase: status.phase ?? "unknown",
        reason: status.error ?? "FIVEDOLLAR_G3_STATUS_FAILED",
      });
    }
    if (status.phase === "complete" || status.status === "complete") {
      return await persistDiagnostic(db, ownerId, {
        status: "complete",
        phase: "complete",
        targets: Number(status.targets ?? 0),
        matched_targets: Number(status.matched_targets ?? 0),
        historical_fixtures_queried: Number(status.historical_fixtures_queried ?? 0),
        historical_fixtures_total: Number(status.historical_fixtures_total ?? 0),
        quotes_saved: Number(status.quotes_saved ?? 0),
      });
    }

    const action = selectFiveDollarScheduledImportAction(status);
    if (!action) {
      return await persistDiagnostic(db, ownerId, {
        status: "skipped",
        phase: status.phase ?? "unknown",
        reason: "FIVEDOLLAR_G3_STATUS_NOT_ACTIONABLE",
      });
    }

    const actionResponse = await runGlobalG3FiveDollarHistoryAction(
      db, oddsDb, ownerId, apiKey, action,
    );
    const progress = await readProgress(actionResponse);
    if (!actionResponse.ok || progress.ok !== true) {
      return await persistDiagnostic(db, ownerId, {
        status: "blocked",
        action,
        phase: progress.phase ?? status.phase ?? "unknown",
        reason: progress.error ?? "FIVEDOLLAR_G3_STEP_FAILED",
      });
    }
    return await persistDiagnostic(db, ownerId, {
      status: progress.phase === "complete" ? "complete" : action === "initialize" ? "initialized" : "progress",
      action,
      phase: progress.phase ?? "unknown",
      targets: Number(progress.targets ?? 0),
      pages_queried: Number(progress.pages_queried ?? 0),
      pages_total: Number(progress.pages_total ?? 0),
      provider_fixtures_seen: Number(progress.provider_fixtures_seen ?? 0),
      matched_targets: Number(progress.matched_targets ?? 0),
      historical_fixtures_queried: Number(progress.historical_fixtures_queried ?? 0),
      historical_fixtures_total: Number(progress.historical_fixtures_total ?? 0),
      quotes_saved: Number(progress.quotes_saved ?? 0),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "FIVEDOLLAR_G3_SCHEDULED_STEP_FAILED";
    const reason = safeCode(detail) ?? "FIVEDOLLAR_G3_SCHEDULED_STEP_FAILED";
    if (ownerId) {
      return await persistDiagnostic(db, ownerId, {
        status: "failed",
        phase: "unknown",
        reason,
      });
    }
    console.error("[moneyball-global-g3-fivedollar-scheduled]", reason);
    return { status: "failed", reason };
  }
}
