import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin } from "../../../utils/d1-auth";
import { readD1MarketOddsAudit } from "../../../utils/d1-market-odds-audit";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);
  const env = getD1Environment(request);
  const db = env?.DB;
  const oddsDb = env?.ODDS;
  if (!db || !oddsDb) return jsonResponse({ ok: false, error: "D1_ODDS_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const params = new URL(request.url).searchParams;
    const date = String(params.get("date") ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date + "T00:00:00.000Z")) ||
        new Date(date + "T00:00:00.000Z").toISOString().slice(0, 10) !== date) {
      return jsonResponse({ ok: false, error: "VALID_BRUSSELS_DATE_REQUIRED" }, 400);
    }
    const limit = Math.max(50, Math.min(5000, Number(params.get("limit") ?? 3000) || 3000));

    // Fixture metadata lives in the operational DB; immutable observations
    // live in the separate ODDS DB. Do not JOIN tables across D1 bindings.
    const observations = await readD1MarketOddsAudit(db, oddsDb, user.id, date, limit);

    return jsonResponse({
      ok: true,
      date,
      observations,
      observation_count: observations.length,
      source: "moneyball-provider-odds-db/provider_odds_observations",
      history_policy: "APPEND_ONLY_FROM_MIGRATION_0032",
    });
  } catch (error) {
    console.error("[market-odds-audit] query failed", error instanceof Error ? error.message : "UNKNOWN");
    return jsonResponse({ ok: false, error: "MARKET_ODDS_AUDIT_QUERY_FAILED" }, 503);
  }
});
