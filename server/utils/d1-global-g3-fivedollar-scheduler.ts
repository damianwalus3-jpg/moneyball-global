import type { D1WorkerEnv } from "./d1-auth";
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
  matched_targets?: number;
  historical_fixtures_queried?: number;
  historical_fixtures_total?: number;
  quotes_saved?: number;
}

export type FiveDollarScheduledImportAction = "initialize" | "step" | null;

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
    const statusResponse = await runGlobalG3FiveDollarHistoryAction(
      db, oddsDb, ownerId, apiKey, "status",
    );
    const status = await readProgress(statusResponse);
    if (!statusResponse.ok || status.ok !== true) {
      return {
        status: "blocked",
        phase: status.phase ?? "unknown",
        reason: status.error ?? "FIVEDOLLAR_G3_STATUS_FAILED",
      };
    }
    if (status.phase === "complete" || status.status === "complete") {
      return {
        status: "complete",
        phase: "complete",
        targets: Number(status.targets ?? 0),
        matched_targets: Number(status.matched_targets ?? 0),
        historical_fixtures_queried: Number(status.historical_fixtures_queried ?? 0),
        historical_fixtures_total: Number(status.historical_fixtures_total ?? 0),
        quotes_saved: Number(status.quotes_saved ?? 0),
      };
    }

    // The user explicitly requested completion of the G3 import. Start only
    // under the same server-side single-owner guard and configured Community
    // secret; the provider's 300/hour and 20/minute ceilings are respected by
    // one persisted, rate-paced batch per scheduled slot.
    const action = selectFiveDollarScheduledImportAction(status);
    if (!action) {
      return {
        status: "skipped",
        phase: status.phase ?? "unknown",
        reason: "FIVEDOLLAR_G3_STATUS_NOT_ACTIONABLE",
      };
    }
    const actionResponse = await runGlobalG3FiveDollarHistoryAction(
      db, oddsDb, ownerId, apiKey, action,
    );
    const progress = await readProgress(actionResponse);
    if (!actionResponse.ok || progress.ok !== true) {
      return {
        status: "blocked",
        action,
        phase: progress.phase ?? status.phase ?? "unknown",
        reason: progress.error ?? "FIVEDOLLAR_G3_STEP_FAILED",
      };
    }
    return {
      status: progress.phase === "complete" ? "complete" : action === "initialize" ? "initialized" : "progress",
      action,
      phase: progress.phase ?? "unknown",
      targets: Number(progress.targets ?? 0),
      pages_queried: Number(progress.pages_queried ?? 0),
      pages_total: Number(progress.pages_total ?? 0),
      matched_targets: Number(progress.matched_targets ?? 0),
      historical_fixtures_queried: Number(progress.historical_fixtures_queried ?? 0),
      historical_fixtures_total: Number(progress.historical_fixtures_total ?? 0),
      quotes_saved: Number(progress.quotes_saved ?? 0),
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "FIVEDOLLAR_G3_SCHEDULED_STEP_FAILED";
    const reason = /^FIVEDOLLAR_[A-Z0-9_]+$/.test(detail)
      ? detail
      : "FIVEDOLLAR_G3_SCHEDULED_STEP_FAILED";
    console.error("[moneyball-global-g3-fivedollar-scheduled]", reason);
    return { status: "failed", reason };
  }
}
