-- One row per completed API-Football archive fixture. Expected goals are nullable:
-- unsupported statistics or missing xG are never interpreted as zero.
CREATE TABLE IF NOT EXISTS mb_european_archive_fixture_stats (
  fixture_id INTEGER PRIMARY KEY
    REFERENCES mb_european_archive_fixtures(fixture_id) ON DELETE CASCADE,
  home_expected_goals REAL
    CHECK (home_expected_goals IS NULL OR (home_expected_goals >= 0 AND home_expected_goals <= 15)),
  away_expected_goals REAL
    CHECK (away_expected_goals IS NULL OR (away_expected_goals >= 0 AND away_expected_goals <= 15)),
  status TEXT NOT NULL
    CHECK (status IN ('available','partial','no_data','error')),
  fetched_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'API-Football',
  next_attempt_at TEXT,
  last_error_code TEXT
);

CREATE INDEX IF NOT EXISTS mb_european_archive_fixture_stats_queue_idx
  ON mb_european_archive_fixture_stats(status, next_attempt_at, fetched_at);
CREATE INDEX IF NOT EXISTS mb_european_archive_fixture_stats_coverage_idx
  ON mb_european_archive_fixture_stats(status, fixture_id);
