import type { D1WorkerEnv } from "./d1-auth";
import { isOddsPapiKeyConfigured } from "./d1-oddspapi";
import { runGlobalG3HistoryAction } from "../routes/api/d1/scan/global-g3-oddspapi-history.post";

interface G3ImportProgress {
  ok?: boolean;
  key_configured?: boolean;
  status?: string;
  phase?: string;
  targets?: number;
  tournaments_total?: number;
  tournaments_queried?: number;
  historical_fixtures_total?: number;
  historical_fixtures_queried?: number;
  quotes_saved?: number;
  provider_errors?: number;
  error?: string;
}

export type G3ScheduledImportAction = "initialize" | "step" | null;

/** Keep the scheduled importer bounded: exactly one persisted API step per 30-minute slot. */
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
    const statusResponse = await runGlobalG3HistoryAction(db, oddsDb, ownerId, apiKey, "status");
    const progress = await readProgress(statusResponse);
    if (!statusResponse.ok || progress.ok !== true) {
      return {
        status: "blocked",
        phase: progress.phase ?? "unknown",
        reason: String(progress.error ?? "ODDSPAPI_G3_STATUS_FAILED").slice(0, 100),
      };
    }
    const action = selectGlobalG3ScheduledImportAction(progress);
    if (!action) {
      return {
        status: progress.phase === "complete" ? "complete" : "skipped",
        phase: progress.phase ?? "unknown",
        reason: progress.key_configured === true ? "NO_SCHEDULED_STEP_REQUIRED" : "KEY_NOT_CONFIGURED",
        targets: Number(progress.targets ?? 0),
        quotes_saved: Number(progress.quotes_saved ?? 0),
      };
    }

    const stepResponse = await runGlobalG3HistoryAction(db, oddsDb, ownerId, apiKey, action);
    const step = await readProgress(stepResponse);
    if (!stepResponse.ok || step.ok !== true) {
      return {
        status: "blocked",
        action,
        phase: step.phase ?? progress.phase ?? "unknown",
        reason: String(step.error ?? "ODDSPAPI_G3_STEP_FAILED").slice(0, 100),
      };
    }
    return {
      status: step.phase === "complete" ? "complete" : "progress",
      action,
      phase: step.phase ?? "unknown",
      targets: Number(step.targets ?? 0),
      tournaments_queried: Number(step.tournaments_queried ?? 0),
      tournaments_total: Number(step.tournaments_total ?? 0),
      historical_fixtures_queried: Number(step.historical_fixtures_queried ?? 0),
      historical_fixtures_total: Number(step.historical_fixtures_total ?? 0),
      quotes_saved: Number(step.quotes_saved ?? 0),
      provider_errors: Number(step.provider_errors ?? 0),
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "ODDSPAPI_G3_SCHEDULED_STEP_FAILED";
    console.error("[moneyball-global-g3-oddspapi-scheduled]", detail.slice(0, 180));
    return { status: "failed", reason: detail.slice(0, 100) };
  }
}
