-- Independent Highlightly result observations and run audit.
-- Applied to all production D1 shards by the existing additive migration pipeline.
CREATE TABLE IF NOT EXISTS moneyball_highlightly_sync_runs (
  id TEXT PRIMARY KEY,
  scheduled_at TEXT NOT NULL,
  completed_at TEXT,
  status TEXT NOT NULL,
  due_matches INTEGER NOT NULL DEFAULT 0,
  provider_dates_requested INTEGER NOT NULL DEFAULT 0,
  matched_fixtures INTEGER NOT NULL DEFAULT 0,
  verified_results_saved INTEGER NOT NULL DEFAULT 0,
  provider_errors TEXT,
  summary TEXT
);
CREATE INDEX IF NOT EXISTS moneyball_highlightly_sync_runs_time_idx
  ON moneyball_highlightly_sync_runs(scheduled_at DESC);

CREATE TABLE IF NOT EXISTS moneyball_highlightly_observations (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  highlightly_match_id TEXT NOT NULL,
  status_short TEXT NOT NULL,
  home_score INTEGER,
  away_score INTEGER,
  kickoff_at TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  UNIQUE(owner_id, match_id, highlightly_match_id)
);
CREATE INDEX IF NOT EXISTS moneyball_highlightly_observations_match_idx
  ON moneyball_highlightly_observations(owner_id, match_id, observed_at DESC);
