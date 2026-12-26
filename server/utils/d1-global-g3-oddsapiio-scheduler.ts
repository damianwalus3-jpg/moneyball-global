import type { D1DatabaseBinding } from "./d1-auth";
import type { D1DatabaseBinding, D1WorkerEnv } from "./d1-auth";
import { runGlobalG3OddsApiIoHistoryAction } from "../routes/api/d1/scan/global-g3-oddsapiio-history.post";

interface OddsApiIoImportProgress {
  ok?: boolean;
  status?: string;
  phase?: string;
  targets?: number;
  source_rows_total?: number | null;
  source_rows_processed?: number;
  offset?: number;
  source_rows_matched?: number;
  unique_matches_linked?: number;
  unmatched_rows?: number;
  ambiguous_rows?: number;
  invalid_rows?: number;
  quotes_inserted?: number;
  error?: string;
  message?: string;
}

export type OddsApiIoScheduledImportAction = "initialize" | "step" | null;

const SCHEDULER_STATE_PREFIX = "global_g3_oddsapiio_scheduler_v1:";

export function getGlobalG3OddsApiIoSchedulerStateDataset(ownerId: string): string {
  return SCHEDULER_STATE_PREFIX + ownerId;
}

export function selectGlobalG3OddsApiIoScheduledImportAction(
  progress: OddsApiIoImportProgress,
): OddsApiIoScheduledImportAction {
  if (progress.ok !== true) return null;
  if (progress.phase === "complete" || progress.status === "complete") return null;
  if (progress.phase === "not_started" ||
      progress.status === "not_started" ||
      progress.status === "invalid_state") return "initialize";
  if (progress.phase === "import" || progress.status === "active") return "step";
  return null;
}

async function readProgress(response: Response): Promise<OddsApiIoImportProgress> {
  const value: unknown = await response.json().catch(() => null);
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as OddsApiIoImportProgress
    : { ok: false, error: "ODDSAPIIO_G3_INVALID_PROGRESS_RESPONSE" };
}

/** Persist only aggregate, secret-free progress. The import plan remains in its own owner namespace. */
async function saveSchedulerState(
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
    source_rows_processed: Number(state["source_rows_processed"] ?? 0),
    source_rows_total: state["source_rows_total"] == null ? null : Number(state["source_rows_total"]),
    source_rows_matched: Number(state["source_rows_matched"] ?? 0),
    unique_matches_linked: Number(state["unique_matches_linked"] ?? 0),
    quotes_inserted: Number(state["quotes_inserted"] ?? 0),
    unmatched_rows: Number(state["unmatched_rows"] ?? 0),
    ambiguous_rows: Number(state["ambiguous_rows"] ?? 0),
    invalid_rows: Number(state["invalid_rows"] ?? 0),
    updated_at: updatedAt,
  };
  const result = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,?,?,?,?,?) ON CONFLICT(dataset) DO UPDATE SET last_id=excluded.last_id," +
      "imported_rows=excluded.imported_rows,expected_rows=excluded.expected_rows," +
      "status=excluded.status,updated_at=excluded.updated_at",
  ).bind(
    getGlobalG3OddsApiIoSchedulerStateDataset(ownerId),
    JSON.stringify(payload),
    payload.quotes_inserted,
    payload.targets,
    status,
    updatedAt,
  ).run();
  if (!result.success) throw new Error("ODDSAPIIO_G3_SCHEDULER_STATE_SAVE_FAILED");
}

/**
 * Advance one bounded step of the free public historical benchmark import.
 * It requires exactly one enabled owner and the production D1/ODDS bindings.
 * It uses no credentials or provider quota and writes only immutable G3
 * benchmark odds; no live quotes, predictions, coupons or settlements.
 */
export async function runD1ScheduledGlobalG3OddsApiIoStep(
  env: D1WorkerEnv,
): Promise<Record<string, unknown>> {
  const db = env.DB;
  const oddsDb = env.ODDS;
  if (!db || !oddsDb) return { status: "skipped", reason: "D1_BINDING_UNAVAILABLE" };

  let activeOwnerId = "";
  const record = async (state: Record<string, unknown>) => {
    if (!activeOwnerId) return;
    try {
      await saveSchedulerState(db, activeOwnerId, state);
    } catch (error) {
      console.error(
        "[moneyball-global-g3-oddsapiio-scheduler-state]",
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
    await record({ status: "running", phase: "status_read" });
    const statusResponse = await runGlobalG3OddsApiIoHistoryAction(db, oddsDb, ownerId, "status");
    const progress = await readProgress(statusResponse);
    if (!statusResponse.ok || progress.ok !== true) {
      const blocked = {
        status: "blocked",
        phase: progress.phase ?? "unknown",
        reason: String(progress.message ?? progress.error ?? "ODDSAPIIO_G3_STATUS_FAILED").slice(0, 100),
      };
      await record(blocked);
      return blocked;
    }

    const action = selectGlobalG3OddsApiIoScheduledImportAction(progress);
    if (!action) {
      const unchanged = {
        status: progress.phase === "complete" ? "complete" : "skipped",
        phase: progress.phase ?? "unknown",
        reason: "NO_SCHEDULED_STEP_REQUIRED",
        targets: Number(progress.targets ?? 0),
        source_rows_processed: Number(progress.source_rows_processed ?? 0),
        source_rows_total: progress.source_rows_total ?? null,
        source_rows_matched: Number(progress.source_rows_matched ?? 0),
        unique_matches_linked: Number(progress.unique_matches_linked ?? 0),
        quotes_inserted: Number(progress.quotes_inserted ?? 0),
        unmatched_rows: Number(progress.unmatched_rows ?? 0),
        ambiguous_rows: Number(progress.ambiguous_rows ?? 0),
        invalid_rows: Number(progress.invalid_rows ?? 0),
      };
      await record(unchanged);
      return unchanged;
    }

    const stepResponse = await runGlobalG3OddsApiIoHistoryAction(db, oddsDb, ownerId, action);
    const step = await readProgress(stepResponse);
    if (!stepResponse.ok || step.ok !== true) {
      const blocked = {
        status: "blocked",
        action,
        phase: step.phase ?? progress.phase ?? "unknown",
        reason: String(step.message ?? step.error ?? "ODDSAPIIO_G3_STEP_FAILED").slice(0, 100),
      };
      await record(blocked);
      return blocked;
    }

    const completed = {
      status: step.phase === "complete" ? "complete" : "progress",
      action,
      phase: step.phase ?? "unknown",
      targets: Number(step.targets ?? 0),
      source_rows_processed: Number(step.source_rows_processed ?? 0),
      source_rows_total: step.source_rows_total ?? null,
      source_rows_matched: Number(step.source_rows_matched ?? 0),
      unique_matches_linked: Number(step.unique_matches_linked ?? 0),
      quotes_inserted: Number(step.quotes_inserted ?? 0),
      unmatched_rows: Number(step.unmatched_rows ?? 0),
      ambiguous_rows: Number(step.ambiguous_rows ?? 0),
      invalid_rows: Number(step.invalid_rows ?? 0),
    };
    await record(completed);
    return completed;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "ODDSAPIIO_G3_SCHEDULED_STEP_FAILED";
    const failed = { status: "failed", reason: detail.slice(0, 100) };
    await record(failed);
    console.error("[moneyball-global-g3-oddsapiio-scheduled]", detail.slice(0, 180));
    return failed;
  }
}
