-- Read-only GLOBAL G3 benchmark input. Only verified API-Football Global History
-- rows are included. Owner identifiers are intentionally omitted from output.
SELECT
  m.external_id AS fixture_id,
  m.country,
  m.competition,
  m.home_team,
  m.away_team,
  COALESCE(r.finished_at, m.kickoff_at) AS kickoff_at,
  r.home_score AS fulltime_home,
  r.away_score AS fulltime_away
FROM matches m
JOIN match_results r
  ON r.match_id = m.id
 AND r.owner_id = m.owner_id
WHERE r.verified = 1
  AND lower(trim(COALESCE(r.source, ''))) = 'api-football-global-history'
  AND lower(trim(COALESCE(m.gender, ''))) IN ('men', 'male', 'm', 'mens', 'men senior')
  AND m.external_id IS NOT NULL
  AND trim(m.external_id) <> ''
  AND m.country IS NOT NULL
  AND trim(m.country) <> ''
  AND m.competition IS NOT NULL
  AND trim(m.competition) <> ''
  AND COALESCE(r.finished_at, m.kickoff_at) >= '2024-01-01T00:00:00'
  AND COALESCE(r.finished_at, m.kickoff_at) < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
ORDER BY kickoff_at ASC, fixture_id ASC;
