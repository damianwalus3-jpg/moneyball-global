-- Match the exact predicates used by the stored dual-source settlement replay:
-- owner_id equality, verified=1, and match_id membership.
-- Keep the existing finished_at index for its independent date-ordered queries.
CREATE INDEX IF NOT EXISTS match_results_owner_verified_match_idx
  ON match_results(owner_id, verified, match_id);
