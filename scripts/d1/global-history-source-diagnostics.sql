-- Read-only aggregate diagnostics; no owner IDs or row-level user data are exported.
SELECT
  COALESCE(r.source, 'NULL') AS result_source,
  COALESCE(m.source, 'NULL') AS match_source,
  lower(trim(COALESCE(m.gender, 'unknown'))) AS gender,
  COUNT(*) AS verified_results
FROM match_results r
JOIN matches m ON m.id = r.match_id AND m.owner_id = r.owner_id
WHERE r.verified = 1
  AND r.home_score IS NOT NULL
  AND r.away_score IS NOT NULL
  AND COALESCE(r.finished_at, m.kickoff_at) >= '2024-01-01T00:00:00'
GROUP BY COALESCE(r.source, 'NULL'), COALESCE(m.source, 'NULL'), lower(trim(COALESCE(m.gender, 'unknown')))
ORDER BY verified_results DESC
LIMIT 50;
