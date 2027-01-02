import { D1_MAX_BOUND_PARAMETERS, D1_QUERY_CHUNK_SIZE } from "./d1-query-chunk";

export interface D1BoundedQuery {
  sql: string;
  bindings: Array<string | number>;
}

export const D1_COUPON_GENERATOR_MAX_MATCHES = 500;
export const D1_COUPON_GENERATOR_MAX_COUPONS = 500;
export const D1_COUPON_GENERATOR_MAX_LEGS = 2_000;
export const D1_COUPON_GENERATOR_MAX_PREDICTIONS_PER_STORE = 1_500;
export const D1_COUPON_PAGE_MAX_PREDICTIONS_PER_STORE = 10_000;
export const D1_COUPON_GENERATOR_MATCH_PAGE_SIZE = 20;
export const D1_COUPON_GENERATOR_PREDICTION_MATCH_ID_CHUNK_SIZE = D1_MAX_BOUND_PARAMETERS - 2;

/**
 * The coupon history screen renders immutable coupon/leg snapshots and
 * match-linked results. It must not load today's complete prediction universe
 * from three shards; only generator mode needs those current fixture rows.
 */
export function shouldLoadTargetMatchContext(view: "generator" | "page"): boolean {
  return view === "generator";
}
const D1_COUPON_GENERATOR_PREDICTION_COLUMNS = [
  "id", "owner_id", "match_id", "model_version", "market", "selection",
  "probability", "confidence", "verdict", "rationale", "created_at",
  "group_name", "odds", "settlement_status", "verified", "note",
  "data_source", "data_coverage", "rejection_reason", "decision_status",
  "source_class", "scan_run_id", "stake", "potential_return", "profit_loss",
].join(",");

/**
 * Compact generator context: today's/tomorrow's fixtures only, prediction
 * rows from model versions the EUROPA generator accepts, and active or
 * target-day coupons. All prediction settlement statuses are retained so
 * benchmark construction matches the previous full-page inputs.
 */
export function buildD1CouponGeneratorMatchesQuery(
  ownerId: string,
  from: string,
  to: string,
  targetDay: string,
  nextDay: string,
  limit = D1_COUPON_GENERATOR_MAX_MATCHES + 1,
  offset = 0,
): D1BoundedQuery {
  const safeLimit = Math.max(1, Math.min(D1_COUPON_GENERATOR_MAX_MATCHES + 1, Math.floor(limit)));
  const safeOffset = Math.max(0, Math.min(D1_COUPON_GENERATOR_MAX_MATCHES, Math.floor(offset)));
  return {
    sql:
      "WITH target_matches AS (" +
        "SELECT * FROM matches INDEXED BY matches_owner_kickoff_idx " +
          "WHERE owner_id = ? AND kickoff_at >= ? AND kickoff_at < ? " +
        "UNION ALL " +
        "SELECT * FROM matches INDEXED BY matches_owner_kickoff_date_idx " +
          "WHERE owner_id = ? AND kickoff_at IS NULL AND kickoff_date BETWEEN ? AND ?" +
      ") SELECT * FROM target_matches " +
      "ORDER BY COALESCE(kickoff_at, kickoff_date) ASC, id ASC LIMIT ? OFFSET ?",
    bindings: [ownerId, from, to, ownerId, targetDay, nextDay, safeLimit, safeOffset],
  };
}

export function buildD1CouponGeneratorCouponsQuery(
  ownerId: string,
  from: string,
  to: string,
  targetDay: string,
): D1BoundedQuery {
  return {
    sql:
      "SELECT * FROM coupons WHERE owner_id = ? AND (" +
      "status IN ('pending','open','in_play') OR " +
      "(created_at >= ? AND created_at < ?) OR " +
      "instr(COALESCE(notes, ''), ?) > 0" +
      ") ORDER BY created_at DESC, id DESC LIMIT " + (D1_COUPON_GENERATOR_MAX_COUPONS + 1),
    bindings: [
      ownerId,
      from,
      to,
      "COUPON_TARGET_DATE_V1:" + targetDay,
    ],
  };
}

export function buildD1CouponGeneratorPredictionQueries(
  ownerId: string,
  matchIds: readonly string[],
  activeModelVersion: string,
  maxRows = D1_COUPON_GENERATOR_MAX_PREDICTIONS_PER_STORE + 1,
): D1BoundedQuery[] {
  const uniqueIds = [...new Set(matchIds.filter((id) => typeof id === "string" && id.length > 0))];
  const queries: D1BoundedQuery[] = [];
  const safeLimit = Math.max(1, Math.floor(maxRows));
  for (let offset = 0; offset < uniqueIds.length; offset += D1_COUPON_GENERATOR_PREDICTION_MATCH_ID_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + D1_COUPON_GENERATOR_PREDICTION_MATCH_ID_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(",");
    queries.push({
      sql:
        "SELECT " + D1_COUPON_GENERATOR_PREDICTION_COLUMNS + " FROM predictions WHERE owner_id = ? AND (" +
        "model_version = ? OR substr(model_version, 1, 6) = 'MANUAL' OR " +
        "substr(model_version, 1, 20) = 'MONEYBALL D1 POISSON'" +
        ") AND INSTR(UPPER(COALESCE(model_version, '')), 'GLOBAL_BETA') = 0 " +
        "AND match_id IN (" + placeholders + ") LIMIT " + safeLimit,
      bindings: [ownerId, activeModelVersion, ...chunk],
    });
  }
  return queries;
}

export function buildD1CouponGeneratorLinkedPredictionQueries(
  ownerId: string,
  predictionIds: readonly string[],
): D1BoundedQuery[] {
  const uniqueIds = [...new Set(predictionIds.filter((id) => typeof id === "string" && id.length > 0))];
  const queries: D1BoundedQuery[] = [];
  for (let offset = 0; offset < uniqueIds.length; offset += D1_QUERY_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + D1_QUERY_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(",");
    queries.push({
      sql:
        "SELECT * FROM predictions WHERE owner_id = ? AND id IN (" + placeholders + ") LIMIT " + (D1_COUPON_GENERATOR_MAX_LEGS + 1),
      bindings: [ownerId, ...chunk],
    });
  }
  return queries;
}

export function buildD1CouponGeneratorLegQueries(
  ownerId: string,
  couponIds: readonly string[],
): D1BoundedQuery[] {
  const uniqueIds = [...new Set(couponIds.filter((id) => typeof id === "string" && id.length > 0))];
  const queries: D1BoundedQuery[] = [];
  for (let offset = 0; offset < uniqueIds.length; offset += D1_QUERY_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + D1_QUERY_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(",");
    queries.push({
      sql:
        "SELECT * FROM coupon_legs WHERE owner_id = ? AND coupon_id IN (" +
        placeholders + ") ORDER BY created_at ASC, leg_number ASC LIMIT " + (D1_COUPON_GENERATOR_MAX_LEGS + 1),
      bindings: [ownerId, ...chunk],
    });
  }
  return queries;
}
