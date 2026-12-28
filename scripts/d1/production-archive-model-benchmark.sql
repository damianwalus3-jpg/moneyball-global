-- Read-only data extraction for a production European archive-only model benchmark.
-- This query reads shared public archive fixtures only; no owner tables are read.

SELECT
  COUNT(*) AS archive_fixtures,
  SUM(CASE WHEN fulltime_home IS NOT NULL AND fulltime_away IS NOT NULL
    AND UPPER(TRIM(status_short)) IN ('FT','AET','PEN') THEN 1 ELSE 0 END) AS archive_results
FROM mb_european_archive_fixtures;

WITH eligible AS (
  SELECT f.fixture_id, f.league_id, f.season, ls.league_name AS competition,
    ls.country, f.kickoff_at, f.home_team, f.away_team,
    f.fulltime_home, f.fulltime_away
  FROM mb_european_archive_fixtures f
  INNER JOIN mb_european_archive_seasons ls
    ON ls.league_id = f.league_id AND ls.season = f.season
  WHERE f.season >= 2024
    AND f.kickoff_at >= '2025-01-01T00:00:00.000Z'
    AND f.kickoff_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')
    AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN')
    AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL
),
ranked AS (
  SELECT *, ROW_NUMBER() OVER (
    PARTITION BY league_id, season ORDER BY kickoff_at DESC, fixture_id DESC
  ) AS league_rank
  FROM eligible
),
candidates AS (
  SELECT * FROM ranked WHERE league_rank <= 96
),
sampled AS (
  SELECT *,
    ROW_NUMBER() OVER (ORDER BY kickoff_at ASC, fixture_id ASC) AS sample_rank,
    COUNT(*) OVER () AS sample_total
  FROM candidates
)
-- Target fixtures stay 2025+; the separate history result set below includes 2024+ for paired sensitivity testing.
SELECT fixture_id, league_id, season, competition, country, kickoff_at,
  home_team, away_team, fulltime_home, fulltime_away
FROM sampled
WHERE CAST(sample_rank * 5000.0 / sample_total AS INTEGER) >
  CAST((sample_rank - 1) * 5000.0 / sample_total AS INTEGER)
ORDER BY kickoff_at ASC, fixture_id ASC
LIMIT 5000;

SELECT f.fixture_id, f.league_id, f.season, ls.league_name AS competition,
  ls.country, f.kickoff_at, f.home_team, f.away_team,
  f.fulltime_home, f.fulltime_away,
  xg.home_expected_goals, xg.away_expected_goals
FROM mb_european_archive_fixtures f
INNER JOIN mb_european_archive_seasons ls
  ON ls.league_id = f.league_id AND ls.season = f.season
LEFT JOIN mb_european_archive_fixture_stats xg
  ON xg.fixture_id = f.fixture_id
  AND xg.status = 'available'
  AND xg.home_expected_goals IS NOT NULL
  AND xg.away_expected_goals IS NOT NULL
WHERE f.season >= 2024
  AND f.kickoff_at >= '2024-01-01T00:00:00.000Z'
  AND f.kickoff_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')
  AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN')
  AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL
ORDER BY f.kickoff_at DESC, f.fixture_id DESC;
