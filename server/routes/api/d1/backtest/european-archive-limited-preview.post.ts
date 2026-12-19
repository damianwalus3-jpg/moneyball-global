import { defineHandler } from "nitro";
import {
  constantTimeEqual,
  getD1Environment,
  jsonResponse,
  validOrigin,
} from "../../../../utils/d1-auth";
import { runD1EuropeanArchiveBacktest } from "../../../../utils/d1-poisson-archive-backtest";

/**
 * Read-only Preview-only data-ablation probe. It compares a synthetic baseline
 * with four prior public archive results per target team against the fuller
 * shared archive. It never reads or writes real owner match history.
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
    const result = await runD1EuropeanArchiveBacktest(
      env.DB,
      "moneyball-preview-synthetic-archive-validation",
      new Date(),
      { baselineMode: "synthetic_limited_archive", includeHistoryDepth: true },
    );
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 240) : "UNKNOWN_ERROR";
    console.error("[moneyball-preview-synthetic-archive-backtest]", detail);
    return jsonResponse({
      ok: false,
      error: "EUROPEAN_ARCHIVE_LIMITED_PREVIEW_BACKTEST_FAILED",
      error_detail: detail,
    }, 500);
  }
});
