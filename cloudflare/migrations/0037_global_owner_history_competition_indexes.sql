-- Narrow the shared GLOBAL owner-history reader to the exact competition
-- before it visits archived fixture/result rows. These indexes complement the
-- existing country/season/kickoff indexes and match the query's normalized
-- country + competition predicates.
CREATE INDEX IF NOT EXISTS mb_european_archive_seasons_country_competition_season_idx
  ON mb_european_archive_seasons(country, lower(trim(league_name)), season, league_id);

CREATE INDEX IF NOT EXISTS mb_global_public_results_country_competition_season_kickoff_idx
  ON mb_global_public_results(country, lower(trim(competition)), season, kickoff_at DESC);

CREATE INDEX IF NOT EXISTS mb_open_matchday_global_country_competition_season_kickoff_idx
  ON mb_open_matchday_global_results(country, lower(trim(competition)), season, kickoff_at DESC);
