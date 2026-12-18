import { defineHandler } from "nitro";
import {
  constantTimeEqual,
  getD1Environment,
  jsonResponse,
  validOrigin,
} from "../../../../utils/d1-auth";
import { runD1EuropeanArchiveBacktest } from "../../../../utils/d1-poisson-archive-backtest";

/**
 * Read-only staging probe. It is intentionally unavailable outside Cloudflare Preview
 * and requires the one-time token created by the staging verification workflow.
 */
export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  if (!env || env.APP_ENV !== "preview") {
    return jsonResponse({ ok: false, error: "NOT_FOUND" }, 404);
  }

  const expected = env.PREVIEW_IMPORT_TOKEN ?? "";
  const authorization = request.headers.get("authorization") ?? "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (expected.length < 32 || !constantTimeEqual(supplied, expected)) {
    return jsonResponse({ ok: false, error: "UNAUTHORIZED" }, 401);
  }

  if (!env.DB) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    // Use a non-existent owner ID so the staging probe reads no personal/user match history.
    const result = await runD1EuropeanArchiveBacktest(env.DB, "moneyball-preview-archive-validation");
    return jsonResponse({ ok: true, ...result });
  } catch {
    return jsonResponse({ ok: false, error: "EUROPEAN_ARCHIVE_PREVIEW_BACKTEST_FAILED" }, 500);
  }
});
