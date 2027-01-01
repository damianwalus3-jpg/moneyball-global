import { D1_QUERY_CHUNK_SIZE } from "./d1-query-chunk";

export interface D1CouponLedgerQuery {
  sql: string;
  bindings: string[];
}

/**
 * Read financial aggregates only for coupons that the page will render.
 * Never scan and GROUP BY the owner's entire bankroll transaction history.
 */
export function buildD1CouponLedgerQueries(
  ownerId: string,
  couponIds: readonly string[],
): D1CouponLedgerQuery[] {
  const uniqueIds = [...new Set(couponIds.filter(id => typeof id === "string" && id.length > 0))];
  const queries: D1CouponLedgerQuery[] = [];
  for (let offset = 0; offset < uniqueIds.length; offset += D1_QUERY_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + D1_QUERY_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(",");
    queries.push({
      sql:
        "SELECT coupon_id, " +
        "SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'return' THEN amount ELSE 0 END) AS recorded_return, " +
        "SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'return' THEN 1 ELSE 0 END) AS return_transaction_count, " +
        "SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'stake' THEN amount ELSE 0 END) AS recorded_stake, " +
        "SUM(CASE WHEN lower(COALESCE(transaction_type, '')) = 'stake' THEN 1 ELSE 0 END) AS stake_transaction_count " +
        "FROM bankroll_transactions WHERE owner_id = ? AND coupon_id IN (" + placeholders + ") " +
        "AND lower(COALESCE(transaction_type, '')) IN ('stake','return') GROUP BY coupon_id",
      bindings: [ownerId, ...chunk],
    });
  }
  return queries;
}
