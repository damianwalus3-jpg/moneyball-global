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
  const [beforeCreatedAt, beforeId] = before?.split("|", 2) ?? [];
  if (before && (!beforeCreatedAt || !beforeId)) {
    return jsonResponse({ ok: false, error: "INVALID_CURSOR" }, 400);
  }

  try {
    const baseSelect = "SELECT p.id, p.match_id, p.model_version, p.market, p.selection, p.probability, p.confidence, p.verdict, p.rationale, p.created_at, p.odds, p.settlement_status, p.verified, p.stake, p.potential_return, p.profit_loss, m.home_team, m.away_team, m.competition, m.country, m.kickoff_at FROM predictions p JOIN matches m ON m.id = p.match_id AND m.owner_id = p.owner_id";
    const query = beforeCreatedAt && beforeId
      ? db.prepare(
          baseSelect + " WHERE p.owner_id = ? AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?)) ORDER BY p.created_at DESC, p.id DESC LIMIT ?",
        ).bind(user.id, beforeCreatedAt, beforeCreatedAt, beforeId, limit)
      : db.prepare(
          baseSelect + " WHERE p.owner_id = ? ORDER BY p.created_at DESC, p.id DESC LIMIT ?",
        ).bind(user.id, limit);

    const result = await query.all<Record<string, unknown>>();
    const rows = result.results ?? [];
    const last = rows.length ? rows[rows.length - 1] : null;
    const nextCursor = rows.length === limit && last
      ? String(last["created_at"]) + "|" + String(last["id"])
      : null;
    return jsonResponse({
      ok: true,
      predictions: rows,
      next_cursor: nextCursor,
    });
  } catch {
    return jsonResponse({ ok: false, error: "HISTORY_QUERY_FAILED" }, 503);
  }
});
