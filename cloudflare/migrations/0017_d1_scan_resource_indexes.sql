-- Keep scanner hot paths on selective indexes instead of repeatedly scanning the
-- long-lived match, result and provider-odds tables.
CREATE INDEX IF NOT EXISTS matches_owner_kickoff_date_idx
  ON matches(owner_id, kickoff_date);
CREATE INDEX IF NOT EXISTS matches_owner_kickoff_day_expr_idx
  ON matches(owner_id, substr(kickoff_at, 1, 10));
CREATE INDEX IF NOT EXISTS matches_owner_source_idx
  ON matches(owner_id, source);
CREATE INDEX IF NOT EXISTS scan_runs_owner_date_started_idx
  ON scan_runs(owner_id, scan_date, started_at DESC);
CREATE INDEX IF NOT EXISTS match_results_owner_verified_finished_idx
  ON match_results(owner_id, verified, finished_at DESC, match_id);
CREATE INDEX IF NOT EXISTS provider_odds_owner_match_capture_idx
  ON provider_odds(owner_id, match_id, captured_at DESC, id DESC);
