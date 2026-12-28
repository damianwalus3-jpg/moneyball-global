import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../../utils/d1-auth";
import {
  importGlobalG3ApiFootballOddsHistoryBrowserBatch,
  readGlobalG3ApiFootballOddsHistoryStatus,
  readGlobalG3ApiFootballOddsHistoryTargets,
  runGlobalG3ApiFootballOddsHistoryStep,
} from "../../../../utils/d1-global-apifootball-odds-history-scheduler";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB;
  const oddsDb = env?.ODDS;
  if (!db || !oddsDb || !env) {
    return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  }

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
    const input = await parseJson<{
      action?: string;
      items?: Array<{ target_id?: string; payload?: unknown }>;
    }>(request);
    const action = String(input?.action ?? "step");
    const apiKeyConfigured = Boolean(
      (env.API_FOOTBALL_KEY ?? env.API_FOOTBALL_API_KEY ?? "").trim() ||
      (env.API_FOOTBALL_PROXY_URL ?? "").trim(),
    );
    if (action === "status") {
      return jsonResponse(await readGlobalG3ApiFootballOddsHistoryStatus(db, user.id, apiKeyConfigured));
    }
    if (action === "targets") {
      return jsonResponse(await readGlobalG3ApiFootballOddsHistoryTargets(db, user.id));
    }
    if (action === "browser_step") {
      if (!Array.isArray(input?.items) || input.items.length === 0 || input.items.length > 25 ||
          input.items.some(item => !item || typeof item.target_id !== "string" || !item.payload || typeof item.payload !== "object")) {
        return jsonResponse({ ok: false, error: "BROWSER_G3_BATCH_INVALID" }, 400);
      }
      const progress = await importGlobalG3ApiFootballOddsHistoryBrowserBatch(
        db,
        oddsDb,
        user.id,
        input.items.map(item => ({ target_id: String(item.target_id), payload: item.payload })),
      );
      return jsonResponse(progress, progress["ok"] === false ? 409 : 200);
    }
    if (action !== "step") {
      return jsonResponse({ ok: false, error: "INVALID_ACTION" }, 400);
    }
    const progress = await runGlobalG3ApiFootballOddsHistoryStep(
      db,
      oddsDb,
      user.id,
      env,
    );
    return jsonResponse(progress, progress["ok"] === false ? 409 : 200);
  } catch (error) {
    const message = error instanceof Error ? error.message : "API_FOOTBALL_GLOBAL_G3_IMPORT_FAILED";
    return jsonResponse({
      ok: false,
      status: "failed",
      error: message.slice(0, 180),
    }, 500);
  }
});
