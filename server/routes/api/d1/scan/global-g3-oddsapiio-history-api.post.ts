import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../../utils/d1-auth";
import {
  readOddsApiIoGlobalG3HistoryStatus,
  runOddsApiIoGlobalG3HistoryStep,
} from "../../../../utils/d1-global-oddsapiio-api-history-scheduler";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB;
  if (!db || !env) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
    const input = await parseJson<{ action?: string }>(request);
    const action = String(input?.action ?? "status");
    if (action === "status") {
      return jsonResponse(await readOddsApiIoGlobalG3HistoryStatus(db, user.id, env));
    }
    if (action !== "step") {
      return jsonResponse({ ok: false, error: "INVALID_ACTION" }, 400);
    }
    if (!env.ODDS) return jsonResponse({ ok: false, error: "ODDS_D1_BINDING_UNAVAILABLE" }, 503);
    const progress = await runOddsApiIoGlobalG3HistoryStep(db, env.ODDS, user.id, env);
    return jsonResponse(progress, progress["ok"] === false ? 409 : 200);
  } catch (error) {
    const message = error instanceof Error ? error.message : "ODDS_API_IO_GLOBAL_G3_IMPORT_FAILED";
    return jsonResponse({
      ok: false,
      status: "failed",
      error: message.slice(0, 180),
    }, 500);
  }
});
