import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";
import { fetchEligibleD1Matches, fetchD1PredictionsForMatches, latestEligibleD1Predictions, getD1MatchDay, isD1CouponCandidate, isMatchUpcoming } from "../../../utils/d1-dashboard";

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
  const db = env?.DB, a = env?.PREDICTIONS_A, b = env?.PREDICTIONS_B;
  if (!db || !a || !b) return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  const user = await getSessionUser(db, request);
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

  try {
    const now = new Date();
    const nowMs = now.getTime();
    const today = brusselsDay();
    const stores = [db, a, b];
    const matches = await fetchEligibleD1Matches(db, user.id);
    const matchById = new Map(matches.map((match) => [match.id, match]));
    const allMatchIds = matches.map((match) => match.id);
    const todayMatches = matches.filter((match) => getD1MatchDay(match) === today);
    const upcomingToday = todayMatches.filter((match) => isMatchUpcoming(match, nowMs));
    const todayUpcomingIds = new Set(upcomingToday.map((match) => match.id));

    const predictions = latestEligibleD1Predictions(
      await fetchD1PredictionsForMatches(stores, user.id, allMatchIds),
    );
    const hitRates: Record<string, { won: number; settled: number; rate: number | null }> = {};
    for (const prediction of predictions) {
      const market = prediction.market;
      if (!["1X2", "DOUBLE_CHANCE", "GOALS"].includes(market)) continue;
      const item = hitRates[market] ?? { won: 0, settled: 0, rate: null };
      if (prediction.verified && (prediction.settlement_status === "won" || prediction.settlement_status === "lost")) {
        item.settled += 1;
        if (prediction.settlement_status === "won") item.won += 1;
      }
      hitRates[market] = item;
    }
    for (const item of Object.values(hitRates)) {
      item.rate = item.settled > 0 ? Math.round((item.won / item.settled) * 1000) / 10 : null;
    }

    const candidateMatches = new Set<string>();
    for (const prediction of predictions) {
      if (!todayUpcomingIds.has(prediction.match_id)) continue;
      const match = matchById.get(prediction.match_id);
      if (isD1CouponCandidate(prediction, match, nowMs)) candidateMatches.add(prediction.match_id);
    }

    const [couponsResult, legsResult, resultsResult, bankroll] = await Promise.all([
      db.prepare(
        "SELECT id, coupon_type, status, source_class, target_legs FROM coupons WHERE owner_id = ? AND lower(status) IN ('pending','open','in_play') AND coupon_type IN ('MAIN','MEGA','EXTRA') AND COALESCE(source_class, 'MODEL') <> 'PAPER' AND target_legs IN (1,3)",
      ).bind(user.id).all<{ id: string; coupon_type: string; status: string; source_class: string | null; target_legs: number }>(),
      db.prepare("SELECT coupon_id, match_id FROM coupon_legs WHERE owner_id = ?").bind(user.id).all<{ coupon_id: string; match_id: string }>(),
      db.prepare("SELECT DISTINCT match_id FROM match_results WHERE owner_id = ? AND verified = 1").bind(user.id).all<{ match_id: string }>(),
      db.prepare("SELECT balance_after FROM bankroll_transactions WHERE owner_id = ? ORDER BY occurred_at DESC, id DESC LIMIT 1").bind(user.id).first<{ balance_after: number | null }>(),
    ]);
    const legsByCoupon = new Map<string, string[]>();
    for (const leg of legsResult.results ?? []) {
      const ids = legsByCoupon.get(leg.coupon_id) ?? [];
      ids.push(leg.match_id);
      legsByCoupon.set(leg.coupon_id, ids);
    }
    let couponsInPlay = 0;
    for (const coupon of couponsResult.results ?? []) {
      const legIds = legsByCoupon.get(coupon.id) ?? [];
      if (legIds.length !== Number(coupon.target_legs)) continue;
      if (legIds.every((matchId) => todayUpcomingIds.has(matchId))) couponsInPlay += 1;
    }

    const verifiedResults = new Set((resultsResult.results ?? []).map((row) => row.match_id));
    const terminal = new Set(["finished", "ft", "aet", "pen", "postponed", "cancelled", "abandoned", "live", "in_play", "1h", "2h", "ht"]);
    const toSettle = matches.filter((match) => {
      if (!match.kickoff_at || Date.parse(match.kickoff_at) >= nowMs) return false;
      if (terminal.has(String(match.status ?? "").toLowerCase())) return false;
      return !verifiedResults.has(match.id);
    }).length;

    return jsonResponse({
      ok: true,
      day: today,
      matches_today: todayMatches.length,
      bankroll: bankroll?.balance_after ?? null,
      coupons_in_play: couponsInPlay,
      candidates: candidateMatches.size,
      to_settle: toSettle,
      hit_rates: hitRates,
      data_sources: {
        operational: "moneyball-global-db",
        predictions: ["moneyball-global-db", "moneyball-predictions-a-db", "moneyball-predictions-b-db"],
      },
    });
  } catch (error) {
    console.error("[d1-dashboard-summary] failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "DASHBOARD_SUMMARY_QUERY_FAILED" }, 503);
  }
});
