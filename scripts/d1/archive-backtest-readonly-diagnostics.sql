-- Read-only production smoke tests for the European archive backtest.
-- This file intentionally contains SELECT statements only.
SELECT
  'archive_counts' AS check_name,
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
)
SELECT
  'target_fixtures' AS check_name,
  COUNT(*) AS eligible_targets,
  COUNT(DISTINCT league_id || ':' || season) AS league_seasons
FROM ranked
WHERE league_rank <= 8;

SELECT
  'owner_history_schema_smoke' AS check_name,
  COUNT(*) AS verified_owner_results
FROM (
  SELECT r.id
  FROM match_results r
  INNER JOIN matches m ON m.id = r.match_id AND m.owner_id = r.owner_id
  WHERE COALESCE(r.finished_at,m.kickoff_at) >= '2025-01-01T00:00:00.000Z'
    AND r.verified = 1
    AND r.home_score IS NOT NULL AND r.away_score IS NOT NULL
  LIMIT 5000
);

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
target_rows AS (
  SELECT fixture_id AS target_fixture_id, kickoff_at AS target_kickoff_at,
    country AS target_country, home_team, away_team
  FROM ranked
  WHERE league_rank <= 8
  ORDER BY kickoff_at DESC, fixture_id DESC
  LIMIT 10
),
search_rows AS (
  SELECT target_fixture_id, home_team AS target_team, target_country AS country,
    json_array(home_team) AS tokens
  FROM target_rows
  UNION ALL
  SELECT target_fixture_id, away_team AS target_team, target_country AS country,
    json_array(away_team) AS tokens
  FROM target_rows
),
matched AS (
  SELECT DISTINCT s.target_fixture_id, s.target_team, f.fixture_id,
    ls.league_name AS competition, ls.country, f.kickoff_at,
    f.status_short, f.home_team, f.away_team, f.fulltime_home, f.fulltime_away
  FROM target_rows t
  INNER JOIN search_rows s ON s.target_fixture_id = t.target_fixture_id
  INNER JOIN mb_european_archive_seasons ls ON lower(ls.country) = lower(t.target_country)
  INNER JOIN mb_european_archive_fixtures f
    ON f.league_id = ls.league_id AND f.season = ls.season
  WHERE lower(s.country) = lower(t.target_country)
    AND julianday(f.kickoff_at) >= julianday('2025-01-01')
    AND julianday(f.kickoff_at) < julianday(t.target_kickoff_at)
    AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN')
    AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL
    AND (
      (SELECT COUNT(*) FROM json_each(s.tokens) token
        WHERE instr(lower(f.home_team),lower(token.value)) > 0
           OR instr(f.home_team,token.value) > 0) = json_array_length(s.tokens)
      OR
      (SELECT COUNT(*) FROM json_each(s.tokens) token
        WHERE instr(lower(f.away_team),lower(token.value)) > 0
           OR instr(f.away_team,token.value) > 0) = json_array_length(s.tokens)
    )
)
SELECT
  'archive_history_matcher_smoke' AS check_name,
  (SELECT COUNT(*) FROM target_rows) AS targets_tested,
  COUNT(*) AS history_links,
  COUNT(DISTINCT target_fixture_id) AS targets_with_history
FROM matched;

EXPLAIN QUERY PLAN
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
target_rows AS (
  SELECT * FROM ranked
  WHERE league_rank <= 8
  ORDER BY kickoff_at DESC, fixture_id DESC
  LIMIT 10
),
search_entries AS (
  SELECT DISTINCT country, home_team AS term FROM target_rows
  UNION
  SELECT DISTINCT country, away_team AS term FROM target_rows
),
search_json AS (
  SELECT json_group_array(json_object('country', country, 'term', term)) AS value
  FROM search_entries
)
SELECT f.fixture_id, f.league_id, f.season, ls.league_name AS competition,
  ls.country, f.kickoff_at, f.status_short, f.home_team, f.away_team,
  f.fulltime_home, f.fulltime_away
FROM mb_european_archive_seasons ls INDEXED BY mb_european_archive_seasons_country_league_idx
CROSS JOIN mb_european_archive_fixtures f INDEXED BY mb_european_archive_fixtures_league_season_idx
WHERE ls.season >= 2024
  AND ls.country IN (SELECT DISTINCT country FROM target_rows)
  AND f.league_id = ls.league_id AND f.season = ls.season
  AND f.kickoff_at >= '2025-01-01T00:00:00.000Z'
  AND f.kickoff_at < (SELECT MAX(kickoff_at) FROM target_rows)
  AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN')
  AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM json_each((SELECT value FROM search_json)) AS search_entry
    WHERE lower(json_extract(search_entry.value,'$.country')) = lower(ls.country)
      AND (
        instr(lower(f.home_team),lower(json_extract(search_entry.value,'$.term'))) > 0
        OR instr(f.home_team,json_extract(search_entry.value,'$.term')) > 0
        OR instr(lower(f.away_team),lower(json_extract(search_entry.value,'$.term'))) > 0
        OR instr(f.away_team,json_extract(search_entry.value,'$.term')) > 0
      )
  )
ORDER BY f.kickoff_at DESC,f.fixture_id DESC
LIMIT 10000;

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
target_rows AS (
  SELECT * FROM ranked
  WHERE league_rank <= 8
  ORDER BY kickoff_at DESC, fixture_id DESC
  LIMIT 10
),
search_entries AS (
  SELECT DISTINCT country, home_team AS term FROM target_rows
  UNION
  SELECT DISTINCT country, away_team AS term FROM target_rows
),
search_json AS (
  SELECT json_group_array(json_object('country', country, 'term', term)) AS value
  FROM search_entries
)
SELECT
  'archive_indexed_candidate_query_smoke' AS check_name,
  COUNT(*) AS candidate_matches,
  COUNT(DISTINCT f.fixture_id) AS unique_candidate_matches
FROM mb_european_archive_seasons ls INDEXED BY mb_european_archive_seasons_country_league_idx
CROSS JOIN mb_european_archive_fixtures f INDEXED BY mb_european_archive_fixtures_league_season_idx
WHERE ls.season >= 2024
  AND ls.country IN (SELECT DISTINCT country FROM target_rows)
  AND f.league_id = ls.league_id AND f.season = ls.season
  AND f.kickoff_at >= '2025-01-01T00:00:00.000Z'
  AND f.kickoff_at < (SELECT MAX(kickoff_at) FROM target_rows)
  AND UPPER(TRIM(f.status_short)) IN ('FT','AET','PEN')
  AND f.fulltime_home IS NOT NULL AND f.fulltime_away IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM json_each((SELECT value FROM search_json)) AS search_entry
    WHERE lower(json_extract(search_entry.value,'$.country')) = lower(ls.country)
      AND (
        instr(lower(f.home_team),lower(json_extract(search_entry.value,'$.term'))) > 0
        OR instr(f.home_team,json_extract(search_entry.value,'$.term')) > 0
        OR instr(lower(f.away_team),lower(json_extract(search_entry.value,'$.term'))) > 0
        OR instr(f.away_team,json_extract(search_entry.value,'$.term')) > 0
      )
  );
