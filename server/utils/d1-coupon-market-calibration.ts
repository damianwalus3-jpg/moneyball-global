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
  scope: "europe" | "global" = "europe",
): Promise<CouponMarketCalibrationProfile[]> {
  const historyStart = new Date(nowMs - 365 * 24 * 60 * 60 * 1000).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  // GLOBAL retains the established pre-EUROPA calibration population and
  // market/selection profile. EUROPA's stricter settlement-time and band /
  // competition hierarchy must not silently change GLOBAL candidate scores.
  if (scope === "global") {
    const legacySql =
      "SELECT id,match_id,market,selection,probability,settlement_status,verified,created_at,source_class,data_coverage " +
      "FROM predictions WHERE owner_id=? AND model_version='MONEYBALL D1 POISSON 1.0' " +
      "AND verified=1 AND settlement_status IN ('won','lost') " +
      "AND probability IS NOT NULL AND CAST(probability AS REAL)>65 AND CAST(probability AS REAL)<=100 " +
      "AND COALESCE(upper(source_class),'MODEL')='MODEL' " +
      "AND created_at>=? AND created_at<? ORDER BY created_at DESC LIMIT 5000";
    const legacyBatches = await Promise.all([db, predictionsA, predictionsB].map(async (store) => {
      const result = await store.prepare(legacySql)
        .bind(ownerId, historyStart, nowIso)
        .all<CouponMarketCalibrationRow>();
      return result.results ?? [];
    }));
    const legacyProfiles = buildCouponMarketCalibrationProfiles(
      legacyBatches.flat().map(row => ({ ...row, settled_at: row.created_at })),
      nowMs,
    );
    return legacyProfiles.filter(profile => profile.level === "MARKET_SELECTION");
  }
  const sql =
    "SELECT p.id,p.match_id,p.market,p.selection,p.probability,p.settlement_status,p.verified,p.created_at,p.source_class,p.data_coverage," +
    "m.competition AS competition,m.country AS country " +
    "FROM predictions p LEFT JOIN matches m ON m.id=p.match_id AND m.owner_id=p.owner_id " +
    "WHERE p.owner_id=? AND p.model_version='MONEYBALL D1 POISSON 1.0' " +
    "AND p.verified=1 AND p.settlement_status IN ('won','lost') " +
    "AND p.probability IS NOT NULL AND CAST(p.probability AS REAL)>65 AND CAST(p.probability AS REAL)<=100 " +
    "AND COALESCE(upper(p.source_class),'MODEL')='MODEL' " +
    "AND p.created_at>=? AND p.created_at<? ORDER BY p.created_at DESC LIMIT 5000";

  const batches = await Promise.all([db, predictionsA, predictionsB].map(async (store) => {
    const result = await store.prepare(sql)
      .bind(ownerId, historyStart, nowIso)
      .all<CouponMarketCalibrationRow>();
    return result.results ?? [];
  }));

  // Settlement timestamps are needed only for matches represented by the
  // bounded prediction sample above. Reading every verified result for the
  // owner made every EUROPA calibration refresh scan the entire lifetime
  // match_results table, even though unrelated fixtures cannot affect a
  // single calibration observation.
  const predictionRows = batches.flat();
  const matchIds = [...new Set(predictionRows
    .map(row => String(row.match_id ?? "").trim())
    .filter(Boolean))];
  const resultRows = matchIds.length
    ? await db.prepare(
        "SELECT match_id,COALESCE(settled_at,verified_at) AS settled_at FROM match_results " +
          "WHERE owner_id=? AND verified=1 AND home_score IS NOT NULL AND away_score IS NOT NULL " +
          "AND COALESCE(settled_at,verified_at) IS NOT NULL " +
          "AND match_id IN (SELECT value FROM json_each(?))",
      ).bind(ownerId, JSON.stringify(matchIds)).all<{ match_id:string; settled_at:string }>()
    : { results: [] as Array<{ match_id:string; settled_at:string }> };
  const settledAtByMatch = new Map((resultRows.results ?? []).map(row=>[row.match_id,row.settled_at]));
  const rows = predictionRows.map(row=>({
    ...row,
    settled_at:settledAtByMatch.get(row.match_id)??null,
  }));

  return buildCouponMarketCalibrationProfiles(rows, nowMs);
}
