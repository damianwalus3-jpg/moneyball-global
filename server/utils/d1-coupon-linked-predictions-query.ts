export interface D1CouponLinkedPredictionsQuery {
  sql: string;
  bindings: string[];
}

/**
 * Owner-scoped, covering-index lookup used by the EUROPA evidence refresh.
 * The caller chunks IDs and uses a Set to deduplicate links in memory, avoiding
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
      "SELECT prediction_id FROM coupon_legs INDEXED BY coupon_legs_owner_prediction_idx " +
      "WHERE owner_id=? AND prediction_id IN (" + placeholders + ")",
    bindings: [owner, ...ids],
  };
}
