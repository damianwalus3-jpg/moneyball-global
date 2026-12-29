-- Open-Matchday supplemental GLOBAL results, fixtures and reference-only odds.
-- The upstream collection is non-commercial with attribution; provider rights
-- remain applicable. Its odds CSV carries a feed-row update time, not an
-- explicitly documented bookmaker price-capture time. Keep that timestamp
-- separate and NEVER write these reference odds into provider_odds/G3/G4.
CREATE TABLE IF NOT EXISTS mb_global_open_matchday_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key TEXT NOT NULL CHECK (source_key = 'open-matchday'),
  source_name TEXT NOT NULL CHECK (source_name = 'open-matchday contributors'),
  source_terms TEXT NOT NULL CHECK (source_terms = 'NON_COMMERCIAL_ATTRIBUTION'),
  source_terms_url TEXT NOT NULL,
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
  UNIQUE (league_key, season_label, kickoff_at, home_team, away_team)
);

CREATE INDEX IF NOT EXISTS mb_global_open_matchday_results_country_season_kickoff_idx
  ON mb_global_open_matchday_results(country, season, kickoff_at DESC);

CREATE INDEX IF NOT EXISTS mb_global_open_matchday_results_league_season_idx
  ON mb_global_open_matchday_results(league_key, season, kickoff_at DESC);

-- These are bookmaker-labelled reference prices from the public compilation.
-- source_update_utc is the dataset row/feed update time, NOT a verified price
-- timestamp. Rows remain informational and cannot satisfy the quote lock.
CREATE TABLE IF NOT EXISTS mb_global_open_matchday_odds_reference (
  id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL CHECK (source_key = 'open-matchday'),
  league_key TEXT NOT NULL,
  match_id TEXT NOT NULL,
  event_id TEXT,
  country TEXT NOT NULL CHECK (lower(trim(country)) <> 'egypt'),
  competition TEXT NOT NULL,
  kickoff_at TEXT NOT NULL,
  home_team TEXT NOT NULL,
  away_team TEXT NOT NULL,
  bookmaker TEXT NOT NULL CHECK (trim(bookmaker) <> ''),
  market TEXT NOT NULL CHECK (market = '1X2'),
  selection TEXT NOT NULL CHECK (selection IN ('1','X','2')),
  odds REAL NOT NULL CHECK (odds > 1 AND odds <= 1000),
  source_update_utc TEXT,
  timestamp_semantics TEXT NOT NULL CHECK (timestamp_semantics = 'FEED_ROW_UPDATE_NOT_PRICE_CAPTURE'),
  source_file_url TEXT NOT NULL,
  source_terms_url TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  UNIQUE (league_key, match_id, bookmaker, selection)
);

CREATE INDEX IF NOT EXISTS mb_global_open_matchday_odds_reference_fixture_idx
  ON mb_global_open_matchday_odds_reference(league_key, match_id, bookmaker);

CREATE INDEX IF NOT EXISTS mb_global_open_matchday_odds_reference_kickoff_idx
  ON mb_global_open_matchday_odds_reference(country, kickoff_at);
