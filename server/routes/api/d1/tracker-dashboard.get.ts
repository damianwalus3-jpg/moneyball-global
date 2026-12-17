import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin, type D1DatabaseBinding } from "../../../utils/d1-auth";
import { dedupeEuropeanMatches, isEligibleEuropeanMatch } from "../../../../src/lib/domain";
import type { Match } from "../../../../src/lib/types";
import {
  buildDashboardHitRates,
  buildDashboardSelectedPicks,
  countDashboardCandidates,
  type D1DashboardPredictionRow,
} from "../../../utils/d1-tracker-dashboard";

function brusselsDay(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

async function rowsForIds<T>(
  db: D1DatabaseBinding,
  ownerId: string,
  ids: string[],
  sqlPrefix: string,
  mapper: (rows: T[]) => void,
): Promise<void> {
  const unique = [...new Set(ids.filter(Boolean))];
  for (let offset = 0; offset < unique.length; offset += 80) {
    const chunk = unique.slice(offset, offset + 80);
    const placeholders = chunk.map(() => "?").join(",");
    const result = await db.prepare(sqlPrefix.replace("__IDS__", placeholders))
      .bind(ownerId, ...chunk)
      .all<T>();
    mapper(result.results ?? []);
  }
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  if (!validOrigin(request)) return jsonResponse({ ok: false, error: "INVALID_ORIGIN" }, 403);

  const env = getD1Environment(request);
  const db = env?.DB, predictionsA = env?.PREDICTIONS_A, predictionsB = env?.PREDICTIONS_B;
  if (!db || !predictionsA || !predictionsB) {
    return jsonResponse({ ok: false, error: "D1_SHARD_BINDING_UNAVAILABLE" }, 503);
  }

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const day = brusselsDay();
    const nowIso = new Date().toISOString();
    const todayMatchResult = await db.prepare(
      "SELECT id,owner_id,scan_run_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,kickoff_date,status,created_at,updated_at,league FROM matches WHERE owner_id = ? AND (kickoff_date = ? OR substr(kickoff_at, 1, 10) = ?) ORDER BY COALESCE(kickoff_at, kickoff_date), id LIMIT 5000",
    ).bind(user.id, day, day).all<Match>();
    const todayMatches = todayMatchResult.results ?? [];
    const eligibleToday = todayMatches.filter(isEligibleEuropeanMatch);
    const todayIds = eligibleToday.map((match) => match.id);
    const stores = [db, predictionsA, predictionsB];

    const todayPredictionRows: D1DashboardPredictionRow[] = [];
    await rowsForIds<D1DashboardPredictionRow>(
      db,
      user.id,
      todayIds,
      "SELECT id,match_id,model_version,market,selection,probability,odds,settlement_status,verdict,verified,created_at,rationale,confidence,data_coverage FROM predictions WHERE owner_id = ? AND match_id IN (__IDS__)",
      (rows) => todayPredictionRows.push(...rows),
    );
    // Predictions are independently sharded; query the same current-day match IDs
    // in both shards and de-duplicate by prediction identity before deriving UI data.
    for (const store of stores.slice(1)) {
      await rowsForIds<D1DashboardPredictionRow>(
        store,
        user.id,
        todayIds,
        "SELECT id,match_id,model_version,market,selection,probability,odds,settlement_status,verdict,verified,created_at,rationale,confidence,data_coverage FROM predictions WHERE owner_id = ? AND match_id IN (__IDS__)",
        (rows) => todayPredictionRows.push(...rows),
      );
    }
    const uniqueTodayPredictions = [...new Map(todayPredictionRows.map((row) => [row.id, row])).values()];

    const [activeCoupons, latestBalance, fallbackBalance, dueRows, historicAggregates] = await Promise.all([
      db.prepare(
        "SELECT COUNT(*) AS count FROM coupons WHERE owner_id = ? AND lower(status) IN ('pending','open','in_play')",
      ).bind(user.id).first<{ count: number }>(),
      db.prepare(
        "SELECT balance_after FROM bankroll_transactions WHERE owner_id = ? ORDER BY occurred_at DESC, rowid DESC LIMIT 1",
      ).bind(user.id).first<{ balance_after: number | null }>(),
      db.prepare(
        "SELECT COUNT(*) AS count, SUM(CASE WHEN transaction_type IN ('deposit','return') THEN abs(amount) WHEN transaction_type IN ('withdrawal','stake') THEN -abs(amount) ELSE amount END) AS balance FROM bankroll_transactions WHERE owner_id = ?",
      ).bind(user.id).first<{ count: number; balance: number | null }>(),
      db.prepare(
        "SELECT id,owner_id,scan_run_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,kickoff_date,status,created_at,updated_at,league FROM matches WHERE owner_id = ? AND kickoff_at IS NOT NULL AND kickoff_at < ? AND lower(status) NOT IN ('finished','postponed','cancelled','abandoned') ORDER BY kickoff_at DESC LIMIT 10000",
      ).bind(user.id, nowIso).all<Match>(),
      Promise.all(stores.map((store) => store.prepare(
        "SELECT match_id,market,SUM(CASE WHEN settlement_status = 'won' THEN 1 ELSE 0 END) AS won,SUM(CASE WHEN settlement_status = 'lost' THEN 1 ELSE 0 END) AS lost FROM predictions WHERE owner_id = ? AND (model_version = 'MONEYBALL GLOBAL 3.8' OR model_version LIKE 'MANUAL%') AND verified = 1 AND settlement_status IN ('won','lost') GROUP BY match_id,market",
      ).bind(user.id).all<{ match_id: string; market: string; won: number; lost: number }>())),
    ]);

    const historicRows = historicAggregates.flatMap((page) => page.results ?? []);
    const historicMatchIds = [...new Set(historicRows.map((row) => row.match_id))];
    const historicMatches: Match[] = [];
    await rowsForIds<Match>(
      db,
      user.id,
      historicMatchIds,
      "SELECT id,owner_id,scan_run_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,kickoff_date,status,created_at,updated_at,league FROM matches WHERE owner_id = ? AND id IN (__IDS__)",
      (rows) => historicMatches.push(...rows),
    );
    const eligibleHistoricIds = new Set(historicMatches.filter(isEligibleEuropeanMatch).map((match) => match.id));
    const hitRates = buildDashboardHitRates(historicRows, eligibleHistoricIds);

    const dueMatches = (dueRows.results ?? []).filter(isEligibleEuropeanMatch);
    const dueMatchIds = dueMatches.map((match) => match.id);
    const verifiedResultIds = new Set<string>();
    await rowsForIds<{ match_id: string }>(
      db,
      user.id,
      dueMatchIds,
      "SELECT match_id FROM match_results WHERE owner_id = ? AND verified = 1 AND match_id IN (__IDS__)",
      (rows) => rows.forEach((row) => verifiedResultIds.add(row.match_id)),
    );

    const verifiedTodayResults: Array<{ match_id: string; home_score: number | null; away_score: number | null; verified: number }> = [];
    await rowsForIds<{ match_id: string; home_score: number | null; away_score: number | null; verified: number }>(
      db,
      user.id,
      todayIds,
      "SELECT match_id,home_score,away_score,verified FROM match_results WHERE owner_id = ? AND verified = 1 AND match_id IN (__IDS__)",
      (rows) => verifiedTodayResults.push(...rows),
    );

    const bankroll = fallbackBalance?.count
      ? (latestBalance?.balance_after ?? Number(fallbackBalance.balance ?? 0))
      : null;
    const summary = {
      matches_today: dedupeEuropeanMatches(eligibleToday).length,
      bankroll,
      coupons_in_play: Number(activeCoupons?.count ?? 0),
      candidates: countDashboardCandidates(uniqueTodayPredictions, eligibleToday),
      to_settle: dueMatchIds.filter((id) => !verifiedResultIds.has(id)).length,
      hit_rates: hitRates,
    };
    const picks = buildDashboardSelectedPicks(
      uniqueTodayPredictions,
      eligibleToday,
      verifiedTodayResults,
      day,
    );

    return jsonResponse({
      ok: true,
      day,
      summary,
      picks,
      data_sources: {
        operational: "moneyball-global-db",
        predictions: ["moneyball-global-db", "moneyball-predictions-a-db", "moneyball-predictions-b-db"],
      },
    });
  } catch (error) {
    console.error("[d1-tracker-dashboard] failed", error instanceof Error ? error.message : String(error));
    return jsonResponse({ ok: false, error: "TRACKER_DASHBOARD_QUERY_FAILED" }, 503);
  }
});
