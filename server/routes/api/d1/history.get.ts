import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const params = new URL(request.url).searchParams;
  const limit = Math.max(1, Math.min(100, Number(params.get("limit") ?? 50) || 50));
  const before = params.get("before");
  try {
    const query = before
      ? db.prepare(
          "SELECT p.id, p.match_id, p.model_version, p.market, p.selection, p.probability, p.confidence, p.verdict, p.rationale, p.created_at, p.odds, p.settlement_status, p.verified, p.stake, p.potential_return, p.profit_loss, m.home_team, m.away_team, m.competition, m.country, m.kickoff_at FROM predictions p JOIN matches m ON m.id = p.match_id AND m.owner_id = p.owner_id WHERE p.owner_id = ? AND p.created_at < ? ORDER BY p.created_at DESC, p.id DESC LIMIT ?",
        ).bind(user.id, before, limit)
      : db.prepare(
          "SELECT p.id, p.match_id, p.model_version, p.market, p.selection, p.probability, p.confidence, p.verdict, p.rationale, p.created_at, p.odds, p.settlement_status, p.verified, p.stake, p.potential_return, p.profit_loss, m.home_team, m.away_team, m.competition, m.country, m.kickoff_at FROM predictions p JOIN matches m ON m.id = p.match_id AND m.owner_id = p.owner_id WHERE p.owner_id = ? ORDER BY p.created_at DESC, p.id DESC LIMIT ?",
        ).bind(user.id, limit);

    const result = await query.all<Record<string, unknown>>();
    const rows = result.results ?? [];
    return jsonResponse({
      ok: true,
      predictions: rows,
      next_cursor: rows.length === limit ? rows[rows.length - 1]?.created_at ?? null : null,
    });
  } catch {
    return jsonResponse({ ok: false, error: "HISTORY_QUERY_FAILED" }, 503);
  }
});
