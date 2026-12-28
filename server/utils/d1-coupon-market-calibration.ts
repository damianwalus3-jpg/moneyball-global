import { type D1DatabaseBinding } from "./d1-auth";
import {
  buildCouponMarketCalibrationProfiles,
  type CouponMarketCalibrationProfile,
  type CouponMarketCalibrationRow,
} from "../../src/lib/coupon-market-calibration";

/**
 * Load an owner's prior, verified model outcomes from all three prediction
 * stores. The query and profile builder are shared by the authoritative coupon
 * writer and the read-only candidate-ranking endpoint.
 */
export async function loadD1CouponMarketCalibrationProfiles(
  db: D1DatabaseBinding,
  predictionsA: D1DatabaseBinding,
  predictionsB: D1DatabaseBinding,
  ownerId: string,
  nowMs = Date.now(),
): Promise<CouponMarketCalibrationProfile[]> {
  const historyStart = new Date(nowMs - 365 * 24 * 60 * 60 * 1000).toISOString();
  const nowIso = new Date(nowMs).toISOString();
  const sql =
    "SELECT p.id,p.match_id,p.market,p.selection,p.probability,p.settlement_status,p.verified,p.created_at,p.source_class,p.data_coverage," +
    "m.competition AS competition,m.country AS country " +
    "FROM predictions p LEFT JOIN matches m ON m.id=p.match_id AND m.owner_id=p.owner_id " +
    "WHERE p.owner_id=? AND p.model_version='MONEYBALL D1 POISSON 1.0' " +
    "AND p.verified=1 AND p.settlement_status IN ('won','lost') " +
    "AND p.probability IS NOT NULL AND CAST(p.probability AS REAL)>65 AND CAST(p.probability AS REAL)<=100 " +
    "AND COALESCE(upper(p.source_class),'MODEL')='MODEL' " +
    "AND p.created_at>=? AND p.created_at<? ORDER BY p.created_at DESC LIMIT 5000";

  const [batches, results] = await Promise.all([
    Promise.all([db, predictionsA, predictionsB].map(async (store) => {
      const result = await store.prepare(sql)
        .bind(ownerId, historyStart, nowIso)
        .all<CouponMarketCalibrationRow>();
      return result.results ?? [];
    })),
    db.prepare(
      "SELECT match_id,COALESCE(settled_at,verified_at) AS settled_at FROM match_results " +
        "WHERE owner_id=? AND verified=1 AND home_score IS NOT NULL AND away_score IS NOT NULL " +
        "AND COALESCE(settled_at,verified_at) IS NOT NULL",
    ).bind(ownerId).all<{ match_id:string; settled_at:string }>(),
  ]);
  const settledAtByMatch = new Map((results.results ?? []).map(row=>[row.match_id,row.settled_at]));
  const rows = batches.flat().map(row=>({
    ...row,
    settled_at:settledAtByMatch.get(row.match_id)??null,
  }));

  return buildCouponMarketCalibrationProfiles(rows, nowMs);
}
