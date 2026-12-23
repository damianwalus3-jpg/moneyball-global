-- Read-only extract of the shared API-Football GLOBAL history archive.
-- This is research/archive data, not authenticated owner history and not a
-- source of verified coupon settlement outcomes.
SELECT
  CAST(f.fixture_id AS TEXT) AS fixture_id,
  s.country,
  s.league_name AS competition,
  f.home_team,
  f.away_team,
  f.kickoff_at,
  f.fulltime_home,
  f.fulltime_away,
  xg.home_expected_goals,
  xg.away_expected_goals,
  CASE
    WHEN xg.status='available'
      AND xg.home_expected_goals IS NOT NULL
      AND xg.away_expected_goals IS NOT NULL
    THEN 1 ELSE 0
  END AS xg_pair_available,
  xg.source AS xg_source,
  f.source AS fixture_source
FROM mb_european_archive_seasons s
INNER JOIN mb_european_archive_fixtures f
  ON f.league_id=s.league_id AND f.season=s.season
LEFT JOIN mb_european_archive_fixture_stats xg
  ON xg.fixture_id=f.fixture_id
WHERE f.source='API-Football'
  AND (xg.source='API-Football' OR xg.source IS NULL)
  AND s.season>=2024
  AND f.kickoff_at>='2024-01-01T00:00:00.000Z'
  AND f.kickoff_at<strftime('%Y-%m-%dT%H:%M:%fZ','now')
  AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN')
  AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL
  AND f.fulltime_home>=0 AND f.fulltime_away>=0
  AND TRIM(COALESCE(f.home_team,''))<>''
  AND TRIM(COALESCE(f.away_team,''))<>''
ORDER BY f.kickoff_at ASC,f.fixture_id ASC;
