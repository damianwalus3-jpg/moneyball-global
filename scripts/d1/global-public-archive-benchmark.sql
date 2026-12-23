-- Read-only chronological GLOBAL model benchmark input.
-- Uses only archived OpenFootball rows admitted by the same GLOBAL competition
-- scope helper in the backtest script. These public model-history rows are NOT
-- owner-verified and MUST NOT be used for coupon/result settlement.
SELECT
  CAST(f.fixture_id AS TEXT) AS fixture_id,
  s.country,
  s.league_name AS competition,
  f.home_team,
  f.away_team,
  f.kickoff_at,
  f.fulltime_home,
  f.fulltime_away,
  'GLOBAL_ARCHIVE' AS source_type,
  f.source AS archive_provider
FROM mb_european_archive_seasons s
JOIN mb_european_archive_fixtures f
  ON f.league_id = s.league_id
 AND f.season = s.season
WHERE f.source = 'OpenFootball'
  AND f.kickoff_at >= '2025-01-01T00:00:00.000Z'
  AND f.kickoff_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  AND UPPER(TRIM(f.status_short)) IN ('FT', 'AET', 'PEN')
  AND f.fulltime_home IS NOT NULL
  AND f.fulltime_away IS NOT NULL
  AND f.fulltime_home >= 0
  AND f.fulltime_away >= 0
  AND TRIM(COALESCE(f.home_team, '')) <> ''
  AND TRIM(COALESCE(f.away_team, '')) <> ''
ORDER BY f.kickoff_at ASC, f.fixture_id ASC;
