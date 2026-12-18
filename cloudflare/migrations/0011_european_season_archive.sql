-- Shared, provider-backed archive of European senior men's domestic league seasons.
-- The archive is global to the app (no owner_id), so all signed-in devices see the same data.
CREATE TABLE IF NOT EXISTS mb_european_archive_catalog (
  season INTEGER PRIMARY KEY CHECK (season >= 2024),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','complete','error')),
  next_page INTEGER NOT NULL DEFAULT 1 CHECK (next_page >= 1),
  pages_total INTEGER NOT NULL DEFAULT 0 CHECK (pages_total >= 0),
  leagues_seen INTEGER NOT NULL DEFAULT 0,
  leagues_imported INTEGER NOT NULL DEFAULT 0,
  last_synced_at TEXT,
  next_attempt_at TEXT,
  last_error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mb_european_archive_seasons (
  league_id INTEGER NOT NULL,
  season INTEGER NOT NULL CHECK (season >= 2024),
  league_name TEXT NOT NULL,
  country TEXT NOT NULL,
  country_code TEXT,
  season_start TEXT,
  season_end TEXT,
  is_current INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0,1)),
  fixtures_coverage INTEGER CHECK (fixtures_coverage IN (0,1) OR fixtures_coverage IS NULL),
  standings_coverage INTEGER CHECK (standings_coverage IN (0,1) OR standings_coverage IS NULL),
  standings_status TEXT NOT NULL DEFAULT 'queued' CHECK (standings_status IN ('queued','complete','error','unsupported')),
  standings_synced_at TEXT,
  standings_next_attempt_at TEXT,
  standings_last_error_code TEXT,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','complete','partial','error','unsupported')),
  next_page INTEGER NOT NULL DEFAULT 1 CHECK (next_page >= 1),
  pages_total INTEGER NOT NULL DEFAULT 0 CHECK (pages_total >= 0),
  fixtures_count INTEGER NOT NULL DEFAULT 0,
  last_synced_at TEXT,
  next_attempt_at TEXT,
  last_error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (league_id, season),
  FOREIGN KEY (season) REFERENCES mb_european_archive_catalog(season) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS mb_european_archive_seasons_queue_idx
  ON mb_european_archive_seasons(status, next_attempt_at, last_synced_at);
CREATE INDEX IF NOT EXISTS mb_european_archive_seasons_country_idx
  ON mb_european_archive_seasons(season, country, league_name);
CREATE INDEX IF NOT EXISTS mb_european_archive_standings_queue_idx
  ON mb_european_archive_seasons(standings_status, standings_next_attempt_at, standings_synced_at);

CREATE TABLE IF NOT EXISTS mb_european_archive_fixtures (
  fixture_id INTEGER PRIMARY KEY,
  league_id INTEGER NOT NULL,
  season INTEGER NOT NULL,
  kickoff_at TEXT NOT NULL,
  status_short TEXT NOT NULL,
  status_long TEXT,
  elapsed INTEGER,
  round TEXT,
  home_team_id INTEGER,
  home_team TEXT NOT NULL,
  away_team_id INTEGER,
  away_team TEXT NOT NULL,
  home_score INTEGER,
  away_score INTEGER,
  halftime_home INTEGER,
  halftime_away INTEGER,
  fulltime_home INTEGER,
  fulltime_away INTEGER,
  extratime_home INTEGER,
  extratime_away INTEGER,
  penalty_home INTEGER,
  penalty_away INTEGER,
  venue_name TEXT,
  venue_city TEXT,
  referee TEXT,
  source TEXT NOT NULL DEFAULT 'API-Football',
  fetched_at TEXT NOT NULL,
  FOREIGN KEY (league_id, season)
    REFERENCES mb_european_archive_seasons(league_id, season) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS mb_european_archive_fixtures_league_season_idx
  ON mb_european_archive_fixtures(league_id, season, kickoff_at);
CREATE INDEX IF NOT EXISTS mb_european_archive_fixtures_season_date_idx
  ON mb_european_archive_fixtures(season, kickoff_at);
CREATE INDEX IF NOT EXISTS mb_european_archive_fixtures_teams_idx
  ON mb_european_archive_fixtures(home_team, away_team, kickoff_at);

CREATE TABLE IF NOT EXISTS mb_european_archive_standings (
  league_id INTEGER NOT NULL,
  season INTEGER NOT NULL,
  group_name TEXT NOT NULL DEFAULT '',
  rank INTEGER NOT NULL,
  team_id INTEGER NOT NULL,
  team_name TEXT NOT NULL,
  points INTEGER,
  goals_diff INTEGER,
  played INTEGER,
  wins INTEGER,
  draws INTEGER,
  loses INTEGER,
  goals_for INTEGER,
  goals_against INTEGER,
  form TEXT,
  description TEXT,
  updated_at TEXT,
  fetched_at TEXT NOT NULL,
  FOREIGN KEY (league_id, season)
    REFERENCES mb_european_archive_seasons(league_id, season) ON DELETE CASCADE,
  PRIMARY KEY (league_id, season, group_name, team_id)
);
CREATE INDEX IF NOT EXISTS mb_european_archive_standings_rank_idx
  ON mb_european_archive_standings(league_id, season, group_name, rank);
