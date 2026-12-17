/** Cloudflare D1 allows at most 100 bound parameters per query. */
export const D1_MAX_BOUND_PARAMETERS = 100;

/** Coupon-page IN queries bind owner_id in addition to the ID list. */
export const D1_QUERY_RESERVED_PARAMETERS = 1;
export const D1_QUERY_CHUNK_SIZE =
  D1_MAX_BOUND_PARAMETERS - D1_QUERY_RESERVED_PARAMETERS;

export function chunkD1QueryValues<T>(values: readonly T[]): T[][] {
  const chunks: T[][] = [];
  for (let offset = 0; offset < values.length; offset += D1_QUERY_CHUNK_SIZE) {
    chunks.push(values.slice(offset, offset + D1_QUERY_CHUNK_SIZE));
  }
  return chunks;
}
