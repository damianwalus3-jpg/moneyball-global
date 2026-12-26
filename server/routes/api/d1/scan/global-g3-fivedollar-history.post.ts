import { defineHandler } from "nitro";
import { jsonResponse, validOrigin } from "../../../../utils/d1-auth";

/**
 * Retired endpoint. Egypt and Egyptian competitions are excluded from GLOBAL.
 * Keep an explicit 410 response so old clients cannot accidentally restart the
 * former Community importer or make provider requests.
 */
export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  return jsonResponse({
    ok: false,
    error: "GLOBAL_COUNTRY_EXCLUDED_BY_POLICY",
    message: "Egypt and Egyptian competitions are excluded from Moneyball GLOBAL.",
  }, 410);
});
