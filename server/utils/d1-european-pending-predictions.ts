export const EUROPEAN_COUPON_MODEL_VERSION = "MONEYBALL D1 POISSON 1.0";

export interface EuropeanPendingPredictionQuery {
  sql: string;
  bindings: Array<string | number | null>;
}

/**
 * Read only the pending, unverified predictions that the EUROPA evidence
 * refresh can actually rebuild. Keep the model literal in SQL so SQLite can
 * prove the partial-index predicate and use the selective production index.
 */
export function buildEuropeanPendingPredictionQuery(
  ownerId: string,
  matchIds: readonly string[],
): EuropeanPendingPredictionQuery | null {
  const ids = [...new Set(matchIds.map(value => String(value).trim()).filter(Boolean))];
  if (!ids.length) return null;
  const placeholders = ids.map(() => "?").join(",");
  return {
    sql:
      "SELECT id,owner_id,match_id,model_version,market,selection,probability,confidence,verdict," +
      "rationale,created_at,odds,settlement_status,verified,data_source,data_coverage,rejection_reason," +
      "decision_status,source_class,prediction_type,pick,selection_status,stake,potential_return,scan_run_id " +
      "FROM predictions INDEXED BY predictions_europe_pending_model_idx WHERE owner_id=? AND match_id IN (" + placeholders + ") " +
      "AND model_version='MONEYBALL D1 POISSON 1.0' " +
      "AND settlement_status='pending' AND verified=0 ORDER BY created_at ASC,id ASC",
    bindings: [ownerId, ...ids],
  };
}
