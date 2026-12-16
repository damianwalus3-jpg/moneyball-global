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

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const day = brusselsDay();
    const [matches, predictions, coupons, bankroll] = await Promise.all([
      db.prepare(
        "SELECT COUNT(*) AS count FROM matches WHERE owner_id = ? AND (kickoff_date = ? OR substr(kickoff_at, 1, 10) = ?)",
      ).bind(user.id, day, day).first<{ count: number }>(),
      db.prepare(
        "SELECT COUNT(*) AS count FROM predictions p JOIN matches m ON m.id = p.match_id WHERE p.owner_id = ? AND (m.kickoff_date = ? OR substr(m.kickoff_at, 1, 10) = ?)",
      ).bind(user.id, day, day).first<{ count: number }>(),
      db.prepare(
        "SELECT COUNT(*) AS count FROM coupons WHERE owner_id = ? AND lower(status) IN ('pending','open','in_play')",
      ).bind(user.id).first<{ count: number }>(),
      db.prepare(
        "SELECT balance_after FROM bankroll_transactions WHERE owner_id = ? ORDER BY occurred_at DESC, rowid DESC LIMIT 1",
      ).bind(user.id).first<{ balance_after: number | null }>(),
    ]);

    return jsonResponse({
      ok: true,
      day,
      matches_today: Number(matches?.count ?? 0),
      predictions_today: Number(predictions?.count ?? 0),
      coupons_in_play: Number(coupons?.count ?? 0),
      bankroll: bankroll?.balance_after ?? null,
      currency: "EUR",
    });
  } catch {
    return jsonResponse({ ok: false, error: "DASHBOARD_QUERY_FAILED" }, 503);
  }
});
