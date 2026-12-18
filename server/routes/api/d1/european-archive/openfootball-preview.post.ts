import { defineHandler } from "nitro";
import {
  constantTimeEqual,
  getD1Environment,
  jsonResponse,
  validOrigin,
} from "../../../../utils/d1-auth";
import { runD1OpenFootballArchiveBatch } from "../../../../utils/d1-openfootball-archive";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  // This route is inert in production even if its URL is guessed.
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
    // Limit this internal staging-only probe to one public season file per call.
    const summary = await runD1OpenFootballArchiveBatch(env, new Date(), fetch, 1);
    return jsonResponse({ ok: summary.ok, summary }, summary.ok ? 200 : 502);
  } catch {
    return jsonResponse({ ok: false, error: "PREVIEW_IMPORT_FAILED" }, 502);
  }
});
