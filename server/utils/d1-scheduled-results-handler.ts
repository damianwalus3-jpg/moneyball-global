import { runD1AutomaticResultSync, type D1ResultSyncSummary } from "./d1-automatic-results-sync";
import type { D1WorkerEnv } from "./d1-auth";

export interface D1ScheduledController {
  scheduledTime: number;
  cron: string;
}

export async function handleD1ScheduledResults(
  controller: D1ScheduledController,
  rawEnv: unknown,
): Promise<void> {
  const env = rawEnv as D1WorkerEnv;
  const db = env.DB;
  const scheduledAt = new Date(controller.scheduledTime).toISOString();
  const runId = crypto.randomUUID();

  if (!db) {
    console.error("[moneyball-d1-results-sync] D1 binding unavailable at scheduled start", {
      scheduledAt,
      cron: controller.cron,
    });
    throw new Error("D1_BINDING_UNAVAILABLE_AT_SCHEDULED_START");
  }

  // Use the same atomic slot claim as manual sync. Cron must not start a
  // second provider run while a manual or scheduled invocation is active.
  const cutoff = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  const startRecord = await db.prepare(
    "INSERT INTO moneyball_result_sync_runs " +
    "(id, scheduled_at, completed_at, status, due_matches, provider_dates_requested, " +
    "verified_results_saved, void_fixtures, predictions_settled, coupons_settled, provider_errors, summary) " +
    "SELECT ?, ?, NULL, 'running', 0, 0, 0, 0, 0, 0, '[]', ? " +
    "WHERE NOT EXISTS (SELECT 1 FROM moneyball_result_sync_runs " +
    "WHERE status = 'running' AND scheduled_at >= ?)",
  ).bind(
    runId,
    scheduledAt,
    JSON.stringify({ phase: "started", cron: controller.cron }),
    cutoff,
  ).run();
  if (!startRecord.success) throw new Error("D1_SCHEDULER_START_RECORD_FAILED");
  if ((startRecord.meta?.changes ?? 0) !== 1) {
    console.log("[moneyball-d1-results-sync] skipped; another result sync owns the slot", JSON.stringify({ scheduledAt, cron: controller.cron }));
    return;
  }

  console.log("[moneyball-d1-results-sync] started", JSON.stringify({ runId, scheduledAt, cron: controller.cron }));

  let summary: D1ResultSyncSummary;
  try {
    summary = await runD1AutomaticResultSync(env, new Date());
  } catch (error) {
    console.error("[moneyball-d1-results-sync] scheduled execution failed", error);
    summary = { ok: false, reason: error instanceof Error ? error.message.slice(0, 300) : "UNKNOWN_ERROR" };
  }

  const completedAt = new Date().toISOString();
  const status = summary.ok
    ? (summary.provider_errors?.length ? "partial" : "success")
    : "blocked";
  const updateRecord = await db.prepare(
    "UPDATE moneyball_result_sync_runs SET completed_at = ?, status = ?, due_matches = ?, " +
    "provider_dates_requested = ?, verified_results_saved = ?, void_fixtures = ?, " +
    "predictions_settled = ?, coupons_settled = ?, provider_errors = ?, summary = ? WHERE id = ?",
  ).bind(
    completedAt,
    status,
    Number(summary.due_matches ?? 0),
    Number(summary.provider_dates_requested ?? 0),
    Number(summary.verified_results_saved ?? 0),
    Number(summary.void_fixtures ?? 0),
    Number(summary.predictions_settled ?? 0),
    Number(summary.coupons_settled ?? 0),
    JSON.stringify(summary.provider_errors ?? []),
    JSON.stringify(summary),
    runId,
  ).run();
  if (!updateRecord.success) throw new Error("D1_SCHEDULER_COMPLETION_RECORD_FAILED");

  const cleanup = await db.prepare(
    "DELETE FROM moneyball_result_sync_runs WHERE scheduled_at < ?",
  ).bind(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()).run();
  if (!cleanup.success) throw new Error("D1_SCHEDULER_HISTORY_CLEANUP_FAILED");

  console.log("[moneyball-d1-results-sync] run", JSON.stringify({ runId, status, scheduledAt, completedAt, ...summary }));
}
