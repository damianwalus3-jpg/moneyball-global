import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const params = new URL(request.url).searchParams;
    const matchId = params.get("matchId");
    const limit = Math.max(1, Math.min(200, Number(params.get("limit") ?? 100) || 100));
    if (matchId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(matchId)) {
      return jsonResponse({ ok: false, error: "INVALID_MATCH_ID" }, 400);
    }

    const statement = matchId
      ? db.prepare(
          "SELECT r.id, r.match_id, r.home_score, r.away_score, r.outcome_1x2, r.verified, r.source, r.finished_at, r.verified_at, r.settled_at, r.notes, m.home_team, m.away_team, m.competition, m.country, m.kickoff_at FROM match_results r JOIN matches m ON m.id = r.match_id AND m.owner_id = r.owner_id WHERE r.owner_id = ? AND r.match_id = ? ORDER BY r.finished_at DESC LIMIT ?",
        ).bind(user.id, matchId, limit)
      : db.prepare(
          "SELECT r.id, r.match_id, r.home_score, r.away_score, r.outcome_1x2, r.verified, r.source, r.finished_at, r.verified_at, r.settled_at, r.notes, m.home_team, m.away_team, m.competition, m.country, m.kickoff_at FROM match_results r JOIN matches m ON m.id = r.match_id AND m.owner_id = r.owner_id WHERE r.owner_id = ? ORDER BY r.finished_at DESC LIMIT ?",
        ).bind(user.id, limit);

    const result = await statement.all<Record<string, unknown>>();
    return jsonResponse({ ok: true, results: result.results ?? [] });
  } catch {
    return jsonResponse({ ok: false, error: "RESULTS_QUERY_FAILED" }, 503);
  }
});
