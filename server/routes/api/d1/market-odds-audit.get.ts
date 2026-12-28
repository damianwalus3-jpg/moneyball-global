import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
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

    const result = await oddsDb.prepare(
      "SELECT o.observation_id,o.source_quote_id,o.match_id,m.kickoff_at,m.home_team,m.away_team,m.competition," +
        "o.provider,o.bookmaker,o.odds,o.phase,o.suspended,o.mapped_market,o.mapped_selection," +
        "o.price_timestamp,o.provider_polled_at,o.captured_at,o.record_kind " +
        "FROM provider_odds_observations o " +
        "JOIN matches m ON m.id=o.match_id AND m.owner_id=o.owner_id " +
        "WHERE o.owner_id=? AND m.kickoff_date=? AND o.record_kind='LIVE_OBSERVATION' " +
        "ORDER BY o.captured_at DESC,o.observation_id DESC LIMIT ?",
    ).bind(user.id, date, limit).all<Record<string, unknown>>();

    return jsonResponse({
      ok: true,
      date,
      observations: result.results ?? [],
      observation_count: result.results?.length ?? 0,
      source: "moneyball-provider-odds-db/provider_odds_observations",
      history_policy: "APPEND_ONLY_FROM_MIGRATION_0032",
    });
  } catch (error) {
    console.error("[market-odds-audit] query failed", error instanceof Error ? error.message : "UNKNOWN");
    return jsonResponse({ ok: false, error: "MARKET_ODDS_AUDIT_QUERY_FAILED" }, 503);
  }
});
