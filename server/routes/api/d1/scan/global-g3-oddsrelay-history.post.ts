import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  parseJson,
  validOrigin,
} from "../../../../utils/d1-auth";
import {
  initializeOddsRelayG3Import,
  readOddsRelayG3ImportState,
  runOddsRelayG3ImportStep,
} from "../../../../utils/d1-global-g3-oddsrelay";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB;
  const oddsDb = env?.ODDS;
  if (!env || !db || !oddsDb) {
    return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  }

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
    const input = await parseJson<{ action?: string }>(request);
    const action = String(input?.action ?? "status");
    const apiKey = (env.ODDSRELAY_API_KEY ?? "").trim();
    const keyConfigured = apiKey.length > 0;

    if (action === "status") {
      return jsonResponse(await readOddsRelayG3ImportState(db, user.id, keyConfigured));
    }
    if (!keyConfigured) {
      return jsonResponse({
        ok: false,
        source: "OddsRelay",
        key_configured: false,
        status: "not_configured",
        error: "ODDSRELAY_API_KEY_NOT_CONFIGURED",
      }, 409);
    }
    if (action === "initialize") {
      return jsonResponse(await initializeOddsRelayG3Import(db, user.id, apiKey));
    }
    if (action === "step") {
      return jsonResponse(await runOddsRelayG3ImportStep(db, oddsDb, user.id, apiKey));
    }
    return jsonResponse({ ok: false, error: "INVALID_ACTION" }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "ODDSRELAY_G3_IMPORT_FAILED";
    return jsonResponse({
      ok: false,
      source: "OddsRelay",
      status: "failed",
      error: message.slice(0, 180),
    }, 500);
  }
});
