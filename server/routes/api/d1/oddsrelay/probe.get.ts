import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../../utils/d1-auth";
import {
  ODDSRELAY_GLOBAL_REGIONS,
  fetchOddsRelayJson,
  summarizeOddsRelayFiles,
  summarizeOddsRelayRegions,
  summarizeOddsRelaySports,
  oddsRelayNextCursor,
  summarizeOddsRelayUsage,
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
  if (!env.DB) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(env.DB, request).catch(() => null);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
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

  const usageResponse = await fetchOddsRelayJson(apiKey, "/v2/usage");
  if (!usageResponse.ok) {
    return jsonResponse({
      ok: false,
      provider: "OddsRelay",
      key_configured: true,
      access: "usage_scope_unverified",
      provider_error: usageResponse.error_code,
      http_status: usageResponse.status,
      token_cost: 0,
    });
  }
  const usage = summarizeOddsRelayUsage(usageResponse.payload);
  const allRegions = summarizeOddsRelayRegions(regionsResponse.payload);
  const allowedCodes = new Set(allRegions.map(region => region.code));
  // /v2/regions is the provider's authoritative list of regions this key can read.
  // /v2/usage.scope describes product filters, not region codes.
  const regionsToProbe: string[] = ODDSRELAY_GLOBAL_REGIONS.filter(
    code => allowedCodes.has(code),
  ).slice(0, 8);
  const probedRegions = new Set<string>(regionsToProbe);
  const sportsByRegion: Record<string, unknown> = {};
  for (const region of regionsToProbe) {
    const competitions: ReturnType<typeof summarizeOddsRelaySports> = [];
    let cursor: string | null = null;
    let pages = 0;
    let failed: { error: string | null; http_status: number } | null = null;
    do {
      const query = new URLSearchParams({ region });
      if (cursor) query.set("cursor", cursor);
      const response = await fetchOddsRelayJson(apiKey, "/v2/sports?" + query.toString());
      if (!response.ok) {
        failed = { error: response.error_code, http_status: response.status };
        break;
      }
      competitions.push(...summarizeOddsRelaySports(response.payload));
      cursor = oddsRelayNextCursor(response.payload);
      pages++;
    } while (cursor && pages < 12);
    sportsByRegion[region] = failed
      ? { status: "error", ...failed, pages }
      : {
        status: "ok",
        pages,
        pagination_complete: cursor === null,
        football_competitions: competitions,
      };
  }

  // The provider confirms that historical file discovery itself costs no
  // tokens. Probe the regions most likely to contribute to non-European GLOBAL.
  const archiveRegions = ["global", "gh", "za", "ng", "ke", "tz"]
    .filter(code => allowedCodes.has(code));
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
    account_status: usage.account_status,
    plan: usage.plan,
    key_products: usage.products,
    scoped_products: usage.scope_products,
    regions: allRegions.map(region => ({
      ...region,
      probed: probedRegions.has(region.code),
    })),
    regions_probed: regionsToProbe,
    archive_regions_probed: archiveRegions,
    football_competitions_by_region: sportsByRegion,
    historical_closing_files: {
      requested_from: historyFrom,
      requested_to: historyTo,
      by_region: historicalFiles,
    },
    next_step: "Exact target-fixture coverage and timestamp semantics must pass a read-only G3 audit before any odds are imported.",
  });
});
