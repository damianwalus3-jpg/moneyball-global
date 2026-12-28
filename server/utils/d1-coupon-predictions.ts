import { D1_QUERY_CHUNK_SIZE } from "./d1-query-chunk";

export interface D1CouponPredictionMatchQuery {
  sql: string;
  bindings: string[];
}

/**
 * Select prediction rows directly through the owner/match composite index.
 * Avoids the old two-step SELECT id ... then SELECT * WHERE id IN (...),
 * which doubled D1 round-trips and enlarged the resource window for each page.
 */
export function buildD1CouponPredictionMatchQueries(
  ownerId: string,
  matchIds: readonly string[],
): D1CouponPredictionMatchQuery[] {
  const uniqueIds = [...new Set(matchIds.filter((id) => typeof id === "string" && id.length > 0))];
  const queries: D1CouponPredictionMatchQuery[] = [];
  for (let offset = 0; offset < uniqueIds.length; offset += D1_QUERY_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + D1_QUERY_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(",");
    queries.push({
      sql: "SELECT * FROM predictions WHERE owner_id = ? AND match_id IN (" + placeholders + ")",
      bindings: [ownerId, ...chunk],
    });
  }
  return queries;
}
