-- Read-only 1X2 prematch quote snapshots retained in the dedicated odds D1.
-- Only provider snapshots captured during the preceding seven days are considered.
SELECT
  provider_fixture_id AS fixture_id,
  provider,
  bookmaker,
  mapped_selection AS selection,
  odds,
  phase,
  suspended,
  captured_at,
  price_timestamp
FROM provider_odds
WHERE mapped_market = '1X2'
  AND provider_fixture_id IS NOT NULL
  AND trim(provider_fixture_id) <> ''
  AND provider IS NOT NULL AND trim(provider) <> ''
  AND bookmaker IS NOT NULL AND trim(bookmaker) <> ''
  AND mapped_selection IN ('1', 'X', '2')
  AND odds > 1
  AND lower(trim(COALESCE(phase, ''))) IN ('prematch', 'pre_match')
  AND COALESCE(suspended, 0) = 0
  AND captured_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')
ORDER BY captured_at DESC;
