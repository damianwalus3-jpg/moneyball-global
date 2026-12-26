import type { D1DatabaseBinding } from "./d1-auth";
import { buildD1GlobalCouponSettlementIntegrityQuery } from "./d1-coupon-finance";
import { buildD1GlobalOwnerG3ValidationSnapshot } from "./d1-global-owner-g3-readiness";
import { readD1GlobalG4Readiness } from "./d1-global-g4-readiness";
import { canBootstrapGlobalG6, evaluateGlobalG6SettlementGate } from "./d1-global-g6-gate";

export interface D1GlobalCouponReadiness {
  g3: {
    gate: string;
    history_fixtures: number;
    validation_forecasts: number;
    holdout_forecasts: number;
    validation_market_triplets: number;
    holdout_market_triplets: number;
  };
  g4: {
    gate: string;
    fresh_global_fixtures: number;
    fresh_quote_rows: number;
    complete_1x2_triplets: number;
    named_bookmakers: number;
  };
  g6: {
    gate: string;
    status: string;
    reasons: string[];
    official_coupons: number;
    settlements_24h: number;
    dual_source_results: number;
    finance_mismatches: number;
  };
  bootstrap_allowed: boolean;
  full_generation_allowed: boolean;
  generated_at: string;
}

/** Recompute every gate on the server for every GLOBAL coupon-write request. */
export async function readD1GlobalCouponReadiness(
  db: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding | undefined,
  ownerId: string,
  now = new Date(),
): Promise<D1GlobalCouponReadiness> {
  const g3Snapshot = await buildD1GlobalOwnerG3ValidationSnapshot(db, oddsDb, ownerId, now);
  const g4 = oddsDb
    ? await readD1GlobalG4Readiness(oddsDb, ownerId, now)
    : null;
  const g6Counts = await db.prepare(buildD1GlobalCouponSettlementIntegrityQuery())
    .first<Record<string, unknown>>();
  const g6 = evaluateGlobalG6SettlementGate(g6Counts, now.toISOString());
  const report = g3Snapshot.report;
  const g3Passed = report.gate === "PASS";
  const g4Passed = g4?.gate === "PASS";
  const bootstrapAllowed = g3Passed && g4Passed && canBootstrapGlobalG6(g6Counts);
  const fullGenerationAllowed = g3Passed && g4Passed && g6.status === "PASS";
  const mismatchFields = [
    "global_duplicate_return_coupons_24h",
    "global_lost_coupons_with_return_24h",
    "global_return_finance_mismatches_24h",
    "global_stake_finance_mismatches_24h",
    "global_wallet_balance_mismatches_24h",
    "global_wallet_balance_missing_24h",
  ];
  const financeMismatches = mismatchFields.reduce(
    (total, field) => total + Math.max(0, Number(g6Counts?.[field] ?? 0)),
    0,
  );

  return {
    g3: {
      gate: report.gate,
      history_fixtures: report.owner_verified_history_fixtures,
      validation_forecasts: report.validation.evaluated,
      holdout_forecasts: report.untouched_holdout.evaluated,
      validation_market_triplets: report.market_implied_comparison.validation_sample,
      holdout_market_triplets: report.market_implied_comparison.holdout_sample,
    },
    g4: {
      gate: g4?.gate ?? "UNAVAILABLE",
      fresh_global_fixtures: g4?.fresh_global_fixtures ?? 0,
      fresh_quote_rows: g4?.fresh_quote_rows ?? 0,
      complete_1x2_triplets: g4?.complete_1x2_triplets ?? 0,
      named_bookmakers: g4?.named_bookmakers ?? 0,
    },
    g6: {
      gate: g6.gate,
      status: g6.status,
      reasons: g6.reasons,
      official_coupons: Number(g6Counts?.["global_official_coupons_total"] ?? 0),
      settlements_24h: Number(g6Counts?.["global_official_settlements_24h"] ?? 0),
      dual_source_results: Number(g6Counts?.["global_coupon_matches_with_verified_dual_source_result"] ?? 0),
      finance_mismatches: financeMismatches,
    },
    bootstrap_allowed: bootstrapAllowed,
    full_generation_allowed: fullGenerationAllowed,
    generated_at: now.toISOString(),
  };
}
