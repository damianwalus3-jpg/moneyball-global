-- D1 did not choose the partial pending index reliably for all pending queue scopes.
-- This deterministic expression index matches the normalized settlement status predicate
-- exactly and keeps the match ID and GLOBAL scope metadata available from the index.
DROP INDEX IF EXISTS predictions_pending_match_coverage_idx;
CREATE INDEX IF NOT EXISTS predictions_settlement_match_coverage_idx
  ON predictions(lower(COALESCE(settlement_status, 'pending')), match_id, data_coverage);
