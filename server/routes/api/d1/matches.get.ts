import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";

function brusselsDay(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  const params = new URL(request.url).searchParams;
  const day = params.get("date") ?? brusselsDay();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return jsonResponse({ ok: false, error: "INVALID_DATE" }, 400);
  }

  try {
    const result = await db.prepare(
      "SELECT id, external_id, source, competition, country, gender, home_team, away_team, kickoff_at, kickoff_date, status, created_at, updated_at FROM matches WHERE owner_id = ? AND (kickoff_date = ? OR substr(kickoff_at, 1, 10) = ?) ORDER BY COALESCE(kickoff_at, kickoff_date) ASC, id ASC LIMIT 150",
    ).bind(user.id, day, day).all<Record<string, unknown>>();

    return jsonResponse({ ok: true, date: day, matches: result.results ?? [] });
  } catch {
    return jsonResponse({ ok: false, error: "MATCHES_QUERY_FAILED" }, 503);
  }
});
