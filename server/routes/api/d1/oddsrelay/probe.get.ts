import { defineHandler } from "nitro";
import { getD1Environment, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import {
  ODDSRELAY_GLOBAL_REGIONS,
  fetchOddsRelayJson,
  summarizeOddsRelayFiles,
  summarizeOddsRelayRegions,
  summarizeOddsRelaySports,
} from "../../../../utils/d1-oddsrelay";

function utcDayOffset(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * No-token discovery only. This endpoint deliberately does not fetch prices
 * or spend the user's trial pool; it establishes region, league and archive
 * availability before any historical rows can be considered for import.
 */
export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  if (!env) return jsonResponse({ ok: false, error: "WORKER_ENV_UNAVAILABLE" }, 503);
  const apiKey = env.ODDSRELAY_API_KEY ?? "";
  if (!apiKey.trim()) {
    return jsonResponse({
      ok: true,
      provider: "OddsRelay",
      key_configured: false,
      access: "not_configured",
      token_cost: 0,
      message: "Dodaj sekret ODDSRELAY_API_KEY w Cloudflare Worker.",
    });
  }

  const regionsResponse = await fetchOddsRelayJson(apiKey, "/v2/regions");
  if (!regionsResponse.ok) {
    return jsonResponse({
      ok: false,
      provider: "OddsRelay",
      key_configured: true,
      access: "rejected",
      provider_error: regionsResponse.error_code,
      http_status: regionsResponse.status,
      token_cost: 0,
    });
  }

  const allRegions = summarizeOddsRelayRegions(regionsResponse.payload);
  const allowedCodes = new Set(allRegions.map(region => region.code));
  const regionsToProbe = ODDSRELAY_GLOBAL_REGIONS.filter(code => allowedCodes.has(code));
  const sportsByRegion: Record<string, unknown> = {};
  for (const region of regionsToProbe) {
    const response = await fetchOddsRelayJson(
      apiKey,
      "/v2/sports?region=" + encodeURIComponent(region),
    );
    sportsByRegion[region] = response.ok
      ? { status: "ok", football_competitions: summarizeOddsRelaySports(response.payload) }
      : { status: "error", error: response.error_code, http_status: response.status };
  }

  // The provider confirms that historical file discovery itself costs no
  // tokens. Probe only GLOBAL and the two directly relevant country regions.
  const archiveRegions = ["global", "gh", "za"].filter(code => allowedCodes.has(code));
  const historyFrom = "2026-11-16";
  const historyTo = utcDayOffset(-1);
  const historicalFiles: Record<string, unknown> = {};
  for (const region of archiveRegions) {
    const query = new URLSearchParams({
      region,
      tier: "closing",
      sports: "soccer",
      from: historyFrom,
      to: historyTo,
    });
    const response = await fetchOddsRelayJson(
      apiKey,
      "/v2/historical/files?" + query.toString(),
    );
    historicalFiles[region] = response.ok
      ? { status: "ok", ...summarizeOddsRelayFiles(response.payload) }
      : { status: "error", error: response.error_code, http_status: response.status };
  }

  return jsonResponse({
    ok: true,
    provider: "OddsRelay",
    key_configured: true,
    access: "ok",
    token_cost: 0,
    historical_product: Object.values(historicalFiles).some(
      value => (value as Record<string, unknown>)["status"] === "ok",
    ) ? "available" : "not_verified",
    regions: allRegions.map(region => ({
      ...region,
      probed: regionsToProbe.includes(region.code),
    })),
    football_competitions_by_region: sportsByRegion,
    historical_closing_files: {
      requested_from: historyFrom,
      requested_to: historyTo,
      by_region: historicalFiles,
    },
    next_step: "Exact target-fixture coverage and timestamp semantics must pass a read-only G3 audit before any odds are imported.",
  });
});
