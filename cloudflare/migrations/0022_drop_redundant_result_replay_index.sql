-- Migration 0021 added an index that duplicated the existing UNIQUE(owner_id, match_id)
-- lookup and was not selected by SQLite's production query planner.
-- Keep the original unique key and the original owner/verified index from migration 0001.
DROP INDEX IF EXISTS match_results_owner_verified_match_idx;
