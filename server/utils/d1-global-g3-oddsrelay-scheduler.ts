import type { D1WorkerEnv } from "./d1-auth";
import { advanceOddsRelayG3Import } from "./d1-global-g3-oddsrelay";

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
): Promise<Record<string, unknown>> {
  const db = env.DB;
  const oddsDb = env.ODDS;
  const apiKey = String(env.ODDSRELAY_API_KEY ?? "").trim();
  if (!db || !oddsDb) return { status: "skipped", reason: "D1_BINDING_UNAVAILABLE" };
  if (!apiKey) return { status: "skipped", reason: "ODDSRELAY_API_KEY_NOT_CONFIGURED" };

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

    const progress = await advanceOddsRelayG3Import(
      db,
      oddsDb,
      activeOwners[0].id,
      apiKey,
    );
    return {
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
  } catch (error) {
    const reason = error instanceof Error ? error.message : "ODDSRELAY_G3_SCHEDULED_STEP_FAILED";
    console.error("[moneyball-global-g3-oddsrelay-scheduled] failed", reason.slice(0, 180));
    return { status: "failed", reason: reason.slice(0, 120) };
  }
}
