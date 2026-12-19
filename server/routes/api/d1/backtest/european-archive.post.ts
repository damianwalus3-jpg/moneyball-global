import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  validOrigin,
} from "../../../../utils/d1-auth";
import { runD1EuropeanArchiveBacktest } from "../../../../utils/d1-poisson-archive-backtest";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  try {
    const result = await runD1EuropeanArchiveBacktest(db, user.id, new Date(), { includeHistoryDepth: true });
    return jsonResponse({ ok: true, ...result });
  } catch {
    return jsonResponse({ ok: false, error: "EUROPEAN_ARCHIVE_BACKTEST_FAILED" }, 500);
  }
});
