-- Speed up country-scoped archive backtests by narrowing the league catalogue first.
-- The backtest then joins fixtures through the existing (league_id, season, kickoff_at) index.
CREATE INDEX IF NOT EXISTS mb_european_archive_seasons_country_league_idx
  ON mb_european_archive_seasons(country, season, league_id);
