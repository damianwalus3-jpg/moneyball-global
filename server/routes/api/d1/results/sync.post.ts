import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
} from "../../../../utils/d1-auth";
import { runD1AutomaticResultSync, type D1ResultSyncSummary } from "../../../../utils/d1-automatic-results-sync";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB;
  if (!db || !env?.PREDICTIONS_A || !env?.PREDICTIONS_B) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const started = new Date();
  const scheduledAt = started.toISOString();
  const cutoff = new Date(started.getTime() - 20 * 60 * 1000).toISOString();
  const runId = crypto.randomUUID();

  try {
    // Claim the shared result-sync slot in one conditional INSERT. A separate
    // SELECT followed by INSERT is racy: manual and scheduled invocations can
    // both observe an empty slot and then start concurrently.
    // Reuse a very recent completed run rather than hitting the free result
    // feeds again when the coupons page is opened or refreshed repeatedly.
    const recent = await db.prepare(
      "SELECT id, completed_at, status, summary FROM moneyball_result_sync_runs " +
      "WHERE completed_at IS NOT NULL AND status IN ('success','partial') " +
      "ORDER BY scheduled_at DESC LIMIT 1",
    ).first<{ id: string; completed_at: string; status: string; summary: string | null }>();
    const recentCompletedAt = Date.parse(String(recent?.completed_at ?? ""));
    if (recent && Number.isFinite(recentCompletedAt) && started.getTime() - recentCompletedAt < 5 * 60 * 1000) {
      let recentSummary: D1ResultSyncSummary = { ok: true };
      try {
        const parsed: unknown = JSON.parse(String(recent.summary ?? "{}"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          recentSummary = parsed as D1ResultSyncSummary;
        }
      } catch {
        // An older run without structured diagnostics is not safe to reuse.
      }
      // A pre-fix run must never suppress the first invocation of the new
      // settlement path, even if it completed only seconds ago.
      const hasCurrentSettlementDiagnostics =
        typeof recentSummary.coupon_reconciliation_sweep_examined === "number" &&
        typeof recentSummary.coupon_leg_snapshot_settlements === "number";
      if (hasCurrentSettlementDiagnostics) {
        return jsonResponse({
          ok: true,
          run_id: recent.id,
          status: recent.status,
          summary: recentSummary,
          reused_recent_run: true,
        });
      }
    }

    const startRecord = await db.prepare(
      "INSERT INTO moneyball_result_sync_runs " +
      "(id, scheduled_at, completed_at, status, due_matches, provider_dates_requested, " +
      "verified_results_saved, void_fixtures, predictions_settled, coupons_settled, provider_errors, summary) " +
      "SELECT ?, ?, NULL, 'running', 0, 0, 0, 0, 0, 0, '[]', ? " +
      "WHERE NOT EXISTS (SELECT 1 FROM moneyball_result_sync_runs " +
      "WHERE status = 'running' AND scheduled_at >= ?)",
    ).bind(runId, scheduledAt, JSON.stringify({ phase: "manual", owner_id: user.id }), cutoff).run();
    if (!startRecord.success) {
      return jsonResponse({ ok: false, error: "RESULT_SYNC_START_FAILED" }, 503);
    }
    if ((startRecord.meta?.changes ?? 0) !== 1) {
      const activeRun = await db.prepare(
        "SELECT id, scheduled_at FROM moneyball_result_sync_runs " +
        "WHERE status = 'running' AND completed_at IS NULL AND scheduled_at >= ? " +
        "ORDER BY scheduled_at DESC LIMIT 1",
      ).bind(cutoff).first<{ id: string; scheduled_at: string }>();
      return jsonResponse({
        ok: true,
        run_id: activeRun?.id ?? null,
        status: "running",
        retry_after_ms: 15_000,
        scheduled_at: activeRun?.scheduled_at ?? null,
        summary: {
          ok: true,
          reason: "RESULT_SYNC_ALREADY_RUNNING",
          phase: "running",
        },
      }, 202);
    }

    let summary: D1ResultSyncSummary;
    try {
      summary = await runD1AutomaticResultSync(env, started);
    } catch (error) {
      console.error("[d1-results-manual-sync] execution failed", error instanceof Error ? error.message : String(error));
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
    if (!updateRecord.success) {
      return jsonResponse({ ok: false, error: "RESULT_SYNC_COMPLETION_RECORD_FAILED" }, 503);
    }

    return jsonResponse({ ok: true, run_id: runId, status, summary });
  } catch (error) {
    console.error("[d1-results-manual-sync] request failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "RESULT_SYNC_FAILED" }, 503);
  }
});
