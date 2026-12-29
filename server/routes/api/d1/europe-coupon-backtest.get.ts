import { defineHandler } from "nitro";
import {
  getD1Environment,
  getSessionUser,
  jsonResponse,
  type D1DatabaseBinding,
} from "../../../utils/d1-auth";
import { isEligibleEuropeanMatch } from "../../../../src/lib/domain";
import type { Match } from "../../../../src/lib/types";
import { selectFreshDecisionQuoteForCoupon } from "../../../../src/lib/coupon-decision-odds";
import { buildNoVigCouponMarketBenchmarks, couponMarketBenchmarkKey } from "../../../../src/lib/coupon-market-comparison";
import { runChronologicalCouponSelectionBacktest, type ChronologicalCouponBacktestRow } from "../../../../src/lib/coupon-chronological-backtest";

interface BacktestPredictionRow extends Record<string, unknown> {
  id: string;
  match_id: string;
  market: string;
  selection: string;
  probability: number;
  settlement_status: string;
  verified: number | boolean;
  created_at: string;
  settled_at: string | null;
  source_class: string | null;
  data_coverage: Record<string, unknown> | string | null;
  kickoff_at: string;
  competition: string;
  country: string;
  home_team: string;
  away_team: string;
  gender: string;
  status: string;
}

async function loadPredictionRows(
  store: D1DatabaseBinding,
  ownerId: string,
  historyStart: string,
): Promise<BacktestPredictionRow[]> {
  const result = await store.prepare(
    "SELECT p.id,p.match_id,p.market,p.selection,p.probability,p.settlement_status,p.verified," +
      "p.created_at,p.source_class,p.data_coverage," +
      "m.kickoff_at,m.competition,m.country,m.home_team,m.away_team,m.gender,m.status " +
      "FROM predictions p " +
      "JOIN matches m ON m.id=p.match_id AND m.owner_id=p.owner_id " +
      "WHERE p.owner_id=? AND p.model_version='MONEYBALL D1 POISSON 1.0' " +
      "AND p.verified=1 AND p.settlement_status IN ('won','lost') " +
      "AND p.probability IS NOT NULL AND CAST(p.probability AS REAL)>65 AND CAST(p.probability AS REAL)<=100 " +
      "AND p.created_at>=? " +
      "AND COALESCE(upper(p.source_class),'MODEL')='MODEL' " +
      "ORDER BY m.kickoff_at ASC,p.created_at ASC LIMIT 2000",
  ).bind(ownerId, historyStart).all<BacktestPredictionRow>();
  return result.results ?? [];
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const env = getD1Environment(request);
  const db = env?.DB;
  const predictionsA = env?.PREDICTIONS_A;
  const predictionsB = env?.PREDICTIONS_B;
  if (!db || !predictionsA || !predictionsB) {
    return jsonResponse({ ok: false, error: "D1_PREDICTION_SHARDS_UNAVAILABLE" }, 503);
  }

  try {
    const user = await getSessionUser(db, request);
    if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);

    const nowMs = Date.now();
    const historyStart = new Date(nowMs - 365 * 24 * 60 * 60 * 1000).toISOString();
    const [mainRows, shardARows, shardBRows] = await Promise.all([
      loadPredictionRows(db, user.id, historyStart),
      loadPredictionRows(predictionsA, user.id, historyStart),
      loadPredictionRows(predictionsB, user.id, historyStart),
    ]);
    const verifiedResults = await db.prepare(
      "SELECT match_id,COALESCE(settled_at,verified_at) AS settled_at FROM match_results " +
        "WHERE owner_id=? AND verified=1 AND home_score IS NOT NULL AND away_score IS NOT NULL " +
        "AND COALESCE(settled_at,verified_at) IS NOT NULL",
    ).bind(user.id).all<{ match_id:string; settled_at:string }>();
    const settledAtByMatch = new Map((verifiedResults.results ?? []).map(row=>[row.match_id,row.settled_at]));
    const unique = new Map<string, BacktestPredictionRow>();
    for (const row of [...mainRows, ...shardARows, ...shardBRows]) {
      if (!unique.has(row.id)) unique.set(row.id, row);
    }
    const sourceRows = [...unique.values()].map(row=>({...row,settled_at:settledAtByMatch.get(row.match_id)??null})).filter(row =>
      isEligibleEuropeanMatch({
        id: row.match_id,
        owner_id: user.id,
        source: "API-Football",
        external_id: row.match_id,
        country: row.country,
        competition: row.competition,
        gender: row.gender,
        home_team: row.home_team,
        away_team: row.away_team,
        kickoff_at: row.kickoff_at,
        status: row.status,
      } as unknown as Match)
    );

    const benchmarkInputs = sourceRows.map(row => ({
      match_id: row.match_id,
      market: row.market,
      selection: row.selection,
      kickoff_at: row.kickoff_at,
      as_of: row.created_at,
      data_coverage: row.data_coverage,
    }));
    const benchmarks = buildNoVigCouponMarketBenchmarks(benchmarkInputs, nowMs);
    const backtestRows: ChronologicalCouponBacktestRow[] = [];

    for (const row of sourceRows) {
      const forecastAt = Date.parse(row.created_at);
      const kickoffAt = Date.parse(row.kickoff_at);
      if (!Number.isFinite(forecastAt) || !Number.isFinite(kickoffAt) || forecastAt >= kickoffAt) continue;

      const decision = selectFreshDecisionQuoteForCoupon(
        {
          market: row.market,
          selection: row.selection,
          kickoff_at: row.kickoff_at,
          data_coverage: row.data_coverage,
        },
        Number(row.probability),
        forecastAt,
        0.03,
        1.4,
      );
      if (!decision) continue;

      const benchmark = benchmarks.get(couponMarketBenchmarkKey(row.match_id, row.market, row.selection));
      backtestRows.push({
        id: row.id,
        match_id: row.match_id,
        market: row.market,
        selection: row.selection,
        probability: Number(row.probability),
        settlement_status: row.settlement_status,
        verified: row.verified,
        created_at: row.created_at,
        forecast_created_at: row.created_at,
        settled_at: String(row.settled_at ?? ""),
        source_class: row.source_class ?? "MODEL",
        data_coverage: row.data_coverage,
        competition: row.competition,
        kickoff_at: row.kickoff_at,
        home_team: row.home_team,
        away_team: row.away_team,
        quote: {
          id: decision.id,
          odds: decision.odds,
          provider: decision.provider,
          bookmaker: decision.bookmaker,
          phase: decision.phase,
          suspended: decision.suspended,
          mapped_market: row.market,
          mapped_selection: row.selection,
          captured_at: decision.capturedAt,
          provider_polled_at: decision.providerPolledAt,
          price_timestamp: decision.priceTimestamp,
        },
        market_fair_probability_percent: benchmark?.fair_probability_percent ?? null,
        market_bookmaker_snapshots: benchmark?.bookmaker_snapshots ?? 0,
        market_de_margin_method: benchmark?.de_margin_method ?? "PROPORTIONAL",
      });
    }

    const result = runChronologicalCouponSelectionBacktest(backtestRows, 3);
    return jsonResponse({
      ok: true,
      generated_at: new Date().toISOString(),
      history_window_days: 365,
      source: "owner-scoped D1 predictions and exact prediction-time quote snapshots",
      shards_read: {
        main: mainRows.length,
        predictions_a: shardARows.length,
        predictions_b: shardBRows.length,
      },
      european_matches: sourceRows.length,
      quote_qualified_rows: backtestRows.length,
      result,
    });
  } catch (error) {
    console.error("[europe-coupon-backtest] failed", error instanceof Error ? error.message : "UNKNOWN");
    return jsonResponse({ ok: false, error: "EUROPE_CHRONOLOGICAL_BACKTEST_FAILED" }, 503);
  }
});
