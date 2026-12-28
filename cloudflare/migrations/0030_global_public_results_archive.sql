-- Separate, attributed CC BY 4.0 public GLOBAL results dataset.
-- This table is intentionally isolated from bookmaker odds snapshots and from
-- API-Football owner-verified result tables. Only the GLOBAL model history
-- reader may consume these rows as supplemental, public match-result history.
CREATE TABLE IF NOT EXISTS mb_global_public_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key TEXT NOT NULL CHECK (source_key = 'football-results-dataset'),
  source_name TEXT NOT NULL CHECK (source_name = 'Football Results Dataset by ddevetak'),
  source_license TEXT NOT NULL CHECK (source_license = 'CC BY 4.0'),
  source_license_url TEXT NOT NULL DEFAULT 'https://creativecommons.org/licenses/by/4.0/',
  source_modifications TEXT NOT NULL DEFAULT 'Filtered to thirteen allow-listed senior mens GLOBAL competitions and exact non-overlapping seasons starting in 2024; normalized to UTC full-time result rows.',
  source_url TEXT NOT NULL,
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

CREATE INDEX IF NOT EXISTS mb_global_public_results_country_season_kickoff_idx
  ON mb_global_public_results(country, season, kickoff_at DESC);

CREATE INDEX IF NOT EXISTS mb_global_public_results_country_home_kickoff_idx
  ON mb_global_public_results(country, home_team, kickoff_at DESC);

CREATE INDEX IF NOT EXISTS mb_global_public_results_country_away_kickoff_idx
  ON mb_global_public_results(country, away_team, kickoff_at DESC);

CREATE INDEX IF NOT EXISTS mb_global_public_results_league_season_idx
  ON mb_global_public_results(league_key, season, kickoff_at DESC);
