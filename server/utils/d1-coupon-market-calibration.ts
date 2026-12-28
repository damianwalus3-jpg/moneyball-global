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
    "SELECT id,match_id,market,selection,probability,settlement_status,verified,created_at,source_class,data_coverage " +
    "FROM predictions WHERE owner_id=? AND model_version='MONEYBALL D1 POISSON 1.0' " +
    "AND verified=1 AND settlement_status IN ('won','lost') " +
    "AND probability IS NOT NULL AND CAST(probability AS REAL)>65 AND CAST(probability AS REAL)<=100 " +
    "AND COALESCE(upper(source_class),'MODEL')='MODEL' " +
    "AND created_at>=? AND created_at<? ORDER BY created_at DESC LIMIT 5000";

  const batches = await Promise.all([db, predictionsA, predictionsB].map(async (store) => {
    const result = await store.prepare(sql)
      .bind(ownerId, historyStart, nowIso)
      .all<CouponMarketCalibrationRow>();
    return result.results ?? [];
  }));

  return buildCouponMarketCalibrationProfiles(batches.flat(), nowMs);
}
