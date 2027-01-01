import { D1_QUERY_CHUNK_SIZE } from "./d1-query-chunk";

/**
 * The coupon screen is a recent-history view. Bound its initial response so a
 * large legacy coupon ledger cannot exhaust a Worker while assembling the page.
 * Fetch one extra row to tell the client when older history needs pagination.
 */
export const COUPON_PAGE_COUPON_LIMIT = 500;

export interface D1CouponLegQuery {
  sql: string;
  bindings: string[];
}

/** Fetch legs only for the bounded coupon set displayed by the page. */
export function buildD1CouponLegQueries(
  ownerId: string,
  couponIds: readonly string[],
): D1CouponLegQuery[] {
  const uniqueIds = [...new Set(couponIds.filter((id) => typeof id === "string" && id.length > 0))];
  const queries: D1CouponLegQuery[] = [];
  for (let offset = 0; offset < uniqueIds.length; offset += D1_QUERY_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + D1_QUERY_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(",");
    queries.push({
      sql:
        "SELECT * FROM coupon_legs WHERE owner_id = ? AND coupon_id IN (" +
        placeholders +
        ") ORDER BY created_at ASC, leg_number ASC",
      bindings: [ownerId, ...chunk],
    });
  }
  return queries;
}
