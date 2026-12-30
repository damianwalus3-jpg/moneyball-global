export interface D1CouponLinkedPredictionsQuery {
  sql: string;
  bindings: string[];
}

/**
 * Owner-scoped, selective-index lookup used by the EUROPA evidence refresh.
 * On production's current schema SQLite uses coupon_legs_prediction_idx;
 * after optional migration 0035 it can choose the composite owner/prediction
 * index. The caller chunks IDs and deduplicates results in memory, avoiding
 * a DISTINCT temp sort over coupon_legs.
 */
export function buildD1CouponLinkedPredictionsQuery(
  ownerId: string,
  predictionIds: readonly string[],
): D1CouponLinkedPredictionsQuery | null {
  const owner = ownerId.trim();
  const ids = [...new Set(predictionIds.map(value => String(value).trim()).filter(Boolean))];
  if (!owner || !ids.length) return null;
  const placeholders = ids.map(() => "?").join(",");
  return {
    sql:
      "SELECT prediction_id FROM coupon_legs " +
      "WHERE owner_id=? AND prediction_id IN (" + placeholders + ")",
    bindings: [owner, ...ids],
  };
}
