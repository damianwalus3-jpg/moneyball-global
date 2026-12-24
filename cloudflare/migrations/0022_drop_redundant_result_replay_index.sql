-- Migration 0021 added an explicit composite index already present from migration 0001:
-- match_results_owner_verified_idx(owner_id, verified, match_id).
-- Production EXPLAIN also shows the replay query prefers the UNIQUE(owner_id, match_id)
-- autoindex, which seeks to at most one result row for each owner/match pair.
-- Remove only the extra index added by migration 0021; preserve both original indexes.
DROP INDEX IF EXISTS match_results_owner_verified_match_idx;
