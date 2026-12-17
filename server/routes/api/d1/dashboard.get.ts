import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";
import { dedupeEuropeanMatches, isEligibleEuropeanMatch } from "../../../../src/lib/domain";
import type { Match } from "../../../../src/lib/types";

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
  const env = getD1Environment(request);
  const db = env?.DB;
  const predictionsA = env?.PREDICTIONS_A;
  const predictionsB = env?.PREDICTIONS_B;
  if (!db || !predictionsA || !predictionsB) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const day = brusselsDay();
    const [matches, mainPredictions, shardAPredictions, shardBPredictions, coupons, bankroll] = await Promise.all([
      db.prepare(
        "SELECT id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,kickoff_date,status,league,created_at,updated_at FROM matches WHERE owner_id = ? AND (kickoff_date = ? OR substr(kickoff_at, 1, 10) = ?)",
      ).bind(user.id, day, day).all<Match>(),
      db.prepare(
        "SELECT COUNT(*) AS count FROM predictions p JOIN matches m ON m.id = p.match_id AND m.owner_id = p.owner_id WHERE p.owner_id = ? AND (m.kickoff_date = ? OR substr(m.kickoff_at, 1, 10) = ?)",
      ).bind(user.id, day, day).first<{ count: number }>(),
      predictionsA.prepare(
        "SELECT COUNT(*) AS count FROM predictions p JOIN matches m ON m.id = p.match_id AND m.owner_id = p.owner_id WHERE p.owner_id = ? AND (m.kickoff_date = ? OR substr(m.kickoff_at, 1, 10) = ?)",
      ).bind(user.id, day, day).first<{ count: number }>(),
      predictionsB.prepare(
        "SELECT COUNT(*) AS count FROM predictions p JOIN matches m ON m.id = p.match_id AND m.owner_id = p.owner_id WHERE p.owner_id = ? AND (m.kickoff_date = ? OR substr(m.kickoff_at, 1, 10) = ?)",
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
      matches_today: dedupeEuropeanMatches((matches.results ?? []).filter(isEligibleEuropeanMatch)).length,
      predictions_today:
        Number(mainPredictions?.count ?? 0) +
        Number(shardAPredictions?.count ?? 0) +
        Number(shardBPredictions?.count ?? 0),
      coupons_in_play: Number(coupons?.count ?? 0),
      bankroll: bankroll?.balance_after ?? null,
      currency: "EUR",
      data_sources: {
        operational: "moneyball-global-db",
        predictions: ["moneyball-global-db", "moneyball-predictions-a-db", "moneyball-predictions-b-db"],
      },
    });
  } catch {
    return jsonResponse({ ok: false, error: "DASHBOARD_QUERY_FAILED" }, 503);
  }
});
