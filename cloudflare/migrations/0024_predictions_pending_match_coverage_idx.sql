-- Result sync scans only pending prediction rows when collecting match IDs.
-- Keep match_id ordered and data_coverage available in the index so EUROPA,
-- GLOBAL and combined queue counts can filter without scanning the table.
CREATE INDEX IF NOT EXISTS predictions_pending_match_coverage_idx
  ON predictions(match_id, data_coverage)
  WHERE match_id IS NOT NULL
    AND lower(COALESCE(settlement_status, 'pending')) IN ('pending','open','in_play');
