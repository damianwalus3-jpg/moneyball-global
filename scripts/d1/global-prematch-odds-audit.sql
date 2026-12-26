-- READ-ONLY G4 production audit input from the dedicated ODDS database.
-- The result contains no owner identifiers. Quote rows are joined to the exact
-- canonical D1 match row already selected by the quote importer.
-- This UTC predicate is deliberately a one-day superset on the left and an
-- eight-day superset on the right. The audit code applies the exact seven
-- Europe/Brussels calendar dates, avoiding SQLite's UTC/localtime DST ambiguity.
SELECT
  o.id AS quote_id,
  o.provider,
  o.provider_fixture_id,
  o.bookmaker,
  o.odds,
  o.suspended,
  o.phase,
  o.price_timestamp,
  o.provider_polled_at,
  o.captured_at,
  o.mapped_market,
  o.mapped_selection,
  m.id AS match_id,
  m.external_id AS match_external_id,
  m.source AS match_source,
  m.country,
  m.competition,
  m.gender,
  m.home_team,
  m.away_team,
  m.kickoff_at,
  m.status AS match_status
FROM provider_odds o
INNER JOIN matches m
  ON m.id = o.match_id
 AND m.owner_id = o.owner_id
WHERE o.captured_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')
  AND o.mapped_market IN ('1X2', 'DOUBLE_CHANCE', 'GOALS')
  AND o.mapped_selection IS NOT NULL
  AND TRIM(o.mapped_selection) <> ''
  AND o.odds > 1
  AND o.provider IS NOT NULL AND TRIM(o.provider) <> ''
  AND o.bookmaker IS NOT NULL AND TRIM(o.bookmaker) <> ''
  AND o.provider_fixture_id IS NOT NULL AND TRIM(o.provider_fixture_id) <> ''
  AND m.kickoff_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')
  AND m.kickoff_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 days')
ORDER BY m.kickoff_at ASC, o.captured_at DESC, o.id DESC;
