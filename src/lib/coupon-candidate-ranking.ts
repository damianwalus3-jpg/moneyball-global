import type { NoVigMarketBenchmark } from "./coupon-market-comparison";

export interface ConservativeCouponRanking {
  model_probability_percent: number;
  market_fair_probability_percent: number | null;
  market_edge_percentage_points: number | null;
  market_bookmaker_snapshots: number;
  conservative_probability_percent: number;
  raw_ev_percent: number;
  conservative_ev_percent: number;
  selection_score: number;
  disagreement_haircut_percentage_points: number;
}

export const CONSERVATIVE_COUPON_RANKING_POLICY = {
  minimum_bookmaker_snapshots: 2,
  disagreement_shrinkage: 0.25,
  maximum_disagreement_haircut_percentage_points: 3,
} as const;

/**
 * Ranking-only score: eligibility and authoritative EV gates stay based on
 * calibrated model P and fresh same-scan prices. Where at least two complete
 * no-vig bookmaker snapshots exist, disagreement above the market is shrunk
 * into a capped conservative probability haircut. Missing market benchmarks
 * never create a failure or a synthetic market probability.
 */
export function calculateConservativeCouponRanking(input: {
  modelProbabilityPercent: number;
  odds: number;
  marketBenchmark?: NoVigMarketBenchmark | null;
}): ConservativeCouponRanking {
  const probability = Math.max(0, Math.min(100, Number(input.modelProbabilityPercent)));
  const odds = Number(input.odds);
  const benchmark = input.marketBenchmark ?? null;
  const marketProbability = benchmark?.fair_probability_percent ?? null;
  const marketEdge = marketProbability == null ? null : probability - marketProbability;
  const hasReliableMarket = (benchmark?.bookmaker_snapshots ?? 0) >=
    CONSERVATIVE_COUPON_RANKING_POLICY.minimum_bookmaker_snapshots;
  const haircut = hasReliableMarket && marketEdge != null
    ? Math.min(
        CONSERVATIVE_COUPON_RANKING_POLICY.maximum_disagreement_haircut_percentage_points,
        Math.max(0, marketEdge) * CONSERVATIVE_COUPON_RANKING_POLICY.disagreement_shrinkage,
      )
    : 0;
  const conservativeProbability = Math.max(0, probability - haircut);
  const rawEv = (probability / 100) * odds - 1;
  const conservativeEv = (conservativeProbability / 100) * odds - 1;
  return {
    model_probability_percent: probability,
    market_fair_probability_percent: marketProbability,
    market_edge_percentage_points: marketEdge,
    market_bookmaker_snapshots: benchmark?.bookmaker_snapshots ?? 0,
    conservative_probability_percent: conservativeProbability,
    raw_ev_percent: rawEv * 100,
    conservative_ev_percent: conservativeEv * 100,
    selection_score: conservativeEv * 100,
    disagreement_haircut_percentage_points: haircut,
  };
}

/** Higher risk-adjusted EV ranks first; ties prefer stronger model edge and higher raw P. */
export function compareConservativeCouponRankings(
  left: { selection_score?: number; conservative_ev_percent?: number; market_edge_percentage_points?: number | null; probability: number | null; coupon_ev_percent?: number | null | null },
  right: { selection_score?: number; conservative_ev_percent?: number; market_edge_percentage_points?: number | null; probability: number | null; coupon_ev_percent?: number | null },
): number {
  const leftScore = Number(left.selection_score ?? left.conservative_ev_percent ?? left.coupon_ev_percent ?? -Infinity);
  const rightScore = Number(right.selection_score ?? right.conservative_ev_percent ?? right.coupon_ev_percent ?? -Infinity);
  if (Number.isFinite(leftScore) && Number.isFinite(rightScore) && rightScore !== leftScore) return rightScore - leftScore;
  const leftEdge = Number(left.market_edge_percentage_points ?? -Infinity);
  const rightEdge = Number(right.market_edge_percentage_points ?? -Infinity);
  if (Number.isFinite(leftEdge) && Number.isFinite(rightEdge) && rightEdge !== leftEdge) return rightEdge - leftEdge;
  return Number(right.probability ?? 0) - Number(left.probability ?? 0);
}
