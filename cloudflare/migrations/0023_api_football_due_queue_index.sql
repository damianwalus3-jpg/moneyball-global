-- Result sync scans only canonical API-Football fixtures with numeric provider IDs.
-- Keep the rolling kickoff window and deterministic ID order on a compact partial index.
CREATE INDEX IF NOT EXISTS matches_api_football_due_kickoff_idx
  ON matches(kickoff_at, id, owner_id)
  WHERE source = 'API-Football' AND external_id GLOB '[0-9]*';
