-- Shared, read-only OpenMatchday archive for Global Beta model history.
-- The upstream dataset is for personal/research/non-commercial use only.
-- These rows are NOT owner-verified match results and are never eligible for settlement.
CREATE TABLE IF NOT EXISTS mb_global_openmatchday_competitions (
  folder TEXT NOT NULL,
  season INTEGER NOT NULL CHECK (season >= 2025),
  competition TEXT NOT NULL,
  country TEXT NOT NULL,
  competition_type TEXT NOT NULL CHECK (competition_type IN ('League','Cup')),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','complete','error')),
  fixtures_count INTEGER NOT NULL DEFAULT 0 CHECK (fixtures_count >= 0),
  last_synced_at TEXT,
  next_attempt_at TEXT,
  last_error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (folder, season)
);

CREATE TABLE IF NOT EXISTS mb_global_openmatchday_fixtures (
  external_id TEXT PRIMARY KEY,
  folder TEXT NOT NULL,
  season INTEGER NOT NULL CHECK (season >= 2025),
  kickoff_at TEXT NOT NULL,
  competition TEXT NOT NULL,
  country TEXT NOT NULL,
  competition_type TEXT NOT NULL CHECK (competition_type IN ('League','Cup')),
  home_team TEXT NOT NULL,
  away_team TEXT NOT NULL,
  home_score INTEGER NOT NULL CHECK (home_score >= 0 AND home_score <= 30),
  away_score INTEGER NOT NULL CHECK (away_score >= 0 AND away_score <= 30),
  home_expected_goals REAL,
  away_expected_goals REAL,
  source_provider TEXT,
  fetched_at TEXT NOT NULL,
  FOREIGN KEY (folder, season)
    REFERENCES mb_global_openmatchday_competitions(folder, season) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS mb_global_openmatchday_fixtures_country_date_idx
  ON mb_global_openmatchday_fixtures(country, kickoff_at);
CREATE INDEX IF NOT EXISTS mb_global_openmatchday_fixtures_team_home_idx
  ON mb_global_openmatchday_fixtures(home_team, kickoff_at);
CREATE INDEX IF NOT EXISTS mb_global_openmatchday_fixtures_team_away_idx
  ON mb_global_openmatchday_fixtures(away_team, kickoff_at);
CREATE INDEX IF NOT EXISTS mb_global_openmatchday_fixtures_competition_date_idx
  ON mb_global_openmatchday_fixtures(competition, country, kickoff_at);
