import type { CouponOddsMovementAudit } from "./coupon-market-observation";

export type AutomaticCouponType = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA";
export type AutomaticCouponTypeDiagnostics = { evaluated: number; eligible: number; [reason: string]: number };
export type AutomaticCouponRankingAuditRow = {
  match_id: string;
  fixture_label: string;
  competition: string | null;
  kickoff_at: string | null;
  market: string;
  selection: string;
  model_probability_percent: number;
  market_fair_probability_percent: number | null;
  market_edge_percentage_points: number | null;
  market_bookmaker_snapshots: number;
  bookmaker: string | null;
  odds: number;
  raw_ev_percent: number;
  conservative_probability_percent: number;
  conservative_ev_percent: number;
  disagreement_haircut_percentage_points: number;
};
export type AutomaticCouponDiagnostics = {
  gate_counts: Record<string, number>;
  selection_ranking: {
    method: "CONSERVATIVE_EV_V1";
    candidates_with_two_bookmakers: number;
    candidates_without_reliable_market: number;
    top_candidates: AutomaticCouponRankingAuditRow[];
  };
  odds_movement: {
    status: "LOADED" | "UNAVAILABLE" | "NOT_LOADED";
    observation_count: number;
    movement_series_count: number;
    clv_qualified_count: number;
    top_movements: CouponOddsMovementAudit[];
  };
  by_coupon_type: Record<AutomaticCouponType, AutomaticCouponTypeDiagnostics>;
  write_rejections: Record<string, number>;
  persisted_coupons: number;
  persisted_legs: number;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function safeCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

function safeCountRecord(value: unknown): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries(asRecord(value))) {
    if (typeof count === "number" && Number.isFinite(count)) result[key] = Math.max(0, Math.trunc(count));
  }
  return result;
}

/**
 * Migrate persisted report diagnostics from earlier MONEYBALL releases.
 * Old localStorage reports may predate selection_ranking / odds_movement;
 * rendering must never fail because a cached report has an older shape.
 */
export function normalizeAutomaticCouponDiagnostics(value: unknown): AutomaticCouponDiagnostics {
  const raw = asRecord(value);
  const ranking = asRecord(raw.selection_ranking);
  const movement = asRecord(raw.odds_movement);
  const rawTypes = asRecord(raw.by_coupon_type);
  const statuses = ["LOADED", "UNAVAILABLE", "NOT_LOADED"] as const;
  const movementStatus = statuses.includes(movement.status as typeof statuses[number])
    ? movement.status as typeof statuses[number]
    : "NOT_LOADED";

  const byCouponType = {} as Record<AutomaticCouponType, AutomaticCouponTypeDiagnostics>;
  for (const type of ["MAIN", "MEGA", "JACKPOT", "TADZIA"] as const) {
    const counts = safeCountRecord(rawTypes[type]);
    byCouponType[type] = {
      ...counts,
      evaluated: counts.evaluated ?? 0,
      eligible: counts.eligible ?? 0,
    };
  }

  return {
    gate_counts: safeCountRecord(raw.gate_counts),
    selection_ranking: {
      method: "CONSERVATIVE_EV_V1",
      candidates_with_two_bookmakers: safeCount(ranking.candidates_with_two_bookmakers),
      candidates_without_reliable_market: safeCount(ranking.candidates_without_reliable_market),
      top_candidates: Array.isArray(ranking.top_candidates)
        ? ranking.top_candidates.filter((row) => row && typeof row === "object" && !Array.isArray(row)) as AutomaticCouponRankingAuditRow[]
        : [],
    },
    odds_movement: {
      status: movementStatus,
      observation_count: safeCount(movement.observation_count),
      movement_series_count: safeCount(movement.movement_series_count),
      clv_qualified_count: safeCount(movement.clv_qualified_count),
      top_movements: Array.isArray(movement.top_movements)
        ? movement.top_movements.filter((row) => row && typeof row === "object" && !Array.isArray(row)) as CouponOddsMovementAudit[]
        : [],
    },
    by_coupon_type: byCouponType,
    write_rejections: safeCountRecord(raw.write_rejections),
    persisted_coupons: safeCount(raw.persisted_coupons),
    persisted_legs: safeCount(raw.persisted_legs),
  };
}
