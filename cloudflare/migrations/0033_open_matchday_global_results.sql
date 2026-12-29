-- Private, non-commercial Open-Matchday GLOBAL results archive.
-- Kept separate from CC BY 4.0 sources because Open-Matchday's compilation
-- permits personal/non-commercial use only and upstream rights remain applicable.
CREATE TABLE IF NOT EXISTS mb_open_matchday_global_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key TEXT NOT NULL CHECK (source_key = 'open-matchday'),
  source_name TEXT NOT NULL CHECK (source_name = 'open-matchday'),
  source_license TEXT NOT NULL CHECK (source_license = 'NON_COMMERCIAL_PERSONAL'),
  source_license_url TEXT NOT NULL,
  source_modifications TEXT NOT NULL,
  source_url TEXT NOT NULL,
  upstream_source TEXT NOT NULL,
  league_key TEXT NOT NULL,
  country TEXT NOT NULL CHECK (lower(trim(country)) <> 'egypt'),
  competition TEXT NOT NULL,
  season INTEGER NOT NULL CHECK (season >= 2024),
  season_label TEXT NOT NULL,
  kickoff_at TEXT NOT NULL,
  status_short TEXT NOT NULL CHECK (status_short = 'FT'),
  home_team TEXT NOT NULL,
  away_team TEXT NOT NULL,
  fulltime_home INTEGER NOT NULL CHECK (fulltime_home BETWEEN 0 AND 30),
  fulltime_away INTEGER NOT NULL CHECK (fulltime_away BETWEEN 0 AND 30),
  halftime_home INTEGER CHECK (halftime_home IS NULL OR halftime_home BETWEEN 0 AND 30),
  halftime_away INTEGER CHECK (halftime_away IS NULL OR halftime_away BETWEEN 0 AND 30),
  imported_at TEXT NOT NULL,
  UNIQUE (source_key, league_key, season_label, kickoff_at, home_team, away_team)
);

CREATE INDEX IF NOT EXISTS mb_open_matchday_global_country_season_kickoff_idx
  ON mb_open_matchday_global_results(country, season, kickoff_at DESC);

CREATE INDEX IF NOT EXISTS mb_open_matchday_global_country_home_kickoff_idx
  ON mb_open_matchday_global_results(country, home_team, kickoff_at DESC);

CREATE INDEX IF NOT EXISTS mb_open_matchday_global_country_away_kickoff_idx
  ON mb_open_matchday_global_results(country, away_team, kickoff_at DESC);
