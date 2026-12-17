import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { runD1AutomaticResultSync, type D1ResultSyncSummary } from "../server/utils/d1-automatic-results-sync";
import type { D1WorkerEnv } from "../server/utils/d1-auth";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

// Hosting compresses every response at the edge. Never compress a body (gzip, brotli,
// CompressionStream) or set content-encoding here or in a server route: the body gets encoded
// twice and renders garbled.
export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
  scheduled(controller: { scheduledTime: number; cron: string }, rawEnv: unknown, ctx: { waitUntil(promise: Promise<unknown>): void }) {
    const env = rawEnv as D1WorkerEnv;
    const scheduledAt = new Date(controller.scheduledTime).toISOString();
    const run = (async () => {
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
      try {
        await env.DB?.prepare(
          "INSERT INTO moneyball_result_sync_runs " +
          "(id, scheduled_at, completed_at, status, due_matches, provider_dates_requested, " +
          "verified_results_saved, void_fixtures, predictions_settled, coupons_settled, provider_errors, summary) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ).bind(
          crypto.randomUUID(),
          scheduledAt,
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
        ).run();
        await env.DB?.prepare(
          "DELETE FROM moneyball_result_sync_runs WHERE scheduled_at < ?",
        ).bind(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()).run();
      } catch (error) {
        console.error("[moneyball-d1-results-sync] failed to persist scheduler diagnostics", error);
      }
      console.log("[moneyball-d1-results-sync] run", JSON.stringify({ status, scheduledAt, ...summary }));
    })();
    ctx.waitUntil(run);
  },
};
