-- Exact team-name lookups for the chronological archive backtest.
-- The two indexes let the backtest seek each side's team names and kickoff range directly.
CREATE INDEX IF NOT EXISTS mb_european_archive_fixtures_home_team_kickoff_idx
  ON mb_european_archive_fixtures(home_team, kickoff_at);
CREATE INDEX IF NOT EXISTS mb_european_archive_fixtures_away_team_kickoff_idx
  ON mb_european_archive_fixtures(away_team, kickoff_at);
