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
    const matchId = params.get("matchId");
    const limit = Math.max(1, Math.min(300, Number(params.get("limit") ?? 100) || 100));
    if (!matchId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(matchId)) {
      return jsonResponse({ ok: false, error: "VALID_MATCH_ID_REQUIRED" }, 400);
    }

    const result = await oddsDb.prepare(
      "SELECT o.id, o.match_id, o.provider, o.provider_fixture_id, o.bookmaker, o.sport, o.market_group_id, o.market_id, o.market_name, o.selection_id, o.selection_label, o.selection_side, o.selection_line, o.selection_handicap, o.odds, o.suspended, o.phase, o.price_timestamp, o.provider_polled_at, o.captured_at, o.mapped_market, o.mapped_selection FROM provider_odds o JOIN matches m ON m.id = o.match_id AND m.owner_id = o.owner_id WHERE o.owner_id = ? AND o.match_id = ? ORDER BY COALESCE(o.price_timestamp, o.provider_polled_at, o.captured_at) DESC, o.id DESC LIMIT ?",
    ).bind(user.id, matchId, limit).all<Record<string, unknown>>();

    return jsonResponse({
      ok: true,
      match_id: matchId,
      odds: result.results ?? [],
      source: "moneyball-provider-odds-db",
    });
  } catch {
    return jsonResponse({ ok: false, error: "PROVIDER_ODDS_QUERY_FAILED" }, 503);
  }
});
