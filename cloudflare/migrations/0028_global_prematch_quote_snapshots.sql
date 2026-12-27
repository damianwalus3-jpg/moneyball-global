-- Immutable first-seen pre-match odds snapshots for the independent GLOBAL G3 market benchmark.
-- The live provider_odds cache is intentionally refreshed/upserted. This append-only table
-- retains one verified first snapshot per owner/fixture/bookmaker/market/selection so later
-- refreshes cannot erase the historical pre-match evidence needed for G3.
CREATE TABLE IF NOT EXISTS global_prematch_quote_snapshots (
  snapshot_id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_fixture_id TEXT NOT NULL,
  bookmaker TEXT NOT NULL,
  odds REAL NOT NULL CHECK (odds > 1 AND odds <= 1000),
  suspended INTEGER NOT NULL DEFAULT 0 CHECK (suspended = 0),
  phase TEXT NOT NULL CHECK (phase = 'prematch'),
  price_timestamp TEXT NOT NULL,
  provider_polled_at TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  raw_quote TEXT NOT NULL,
  mapped_market TEXT NOT NULL CHECK (mapped_market = '1X2'),
  mapped_selection TEXT NOT NULL CHECK (mapped_selection IN ('1', 'X', '2')),
  UNIQUE (
    owner_id,
    match_id,
    provider,
    provider_fixture_id,
    bookmaker,
    mapped_market,
    mapped_selection
  )
);

CREATE INDEX IF NOT EXISTS global_prematch_quote_snapshots_owner_match_idx
  ON global_prematch_quote_snapshots(owner_id, match_id, captured_at);

CREATE INDEX IF NOT EXISTS global_prematch_quote_snapshots_owner_fixture_idx
  ON global_prematch_quote_snapshots(owner_id, provider, provider_fixture_id);

-- Preserve the latest source-timestamped PropLine 1X2 cache rows already present
-- at rollout. The source price timestamp must be at/before kickoff and no more than
-- fourteen days before it; rows outside this G3 evidence window are not backfilled.
INSERT OR IGNORE INTO global_prematch_quote_snapshots (
  snapshot_id,owner_id,match_id,provider,provider_fixture_id,bookmaker,odds,suspended,phase,
  price_timestamp,provider_polled_at,captured_at,raw_quote,mapped_market,mapped_selection
)
SELECT
  lower(hex(randomblob(16))),
  p.owner_id,
  p.match_id,
  p.provider,
  p.provider_fixture_id,
  p.bookmaker,
  p.odds,
  p.suspended,
  p.phase,
  p.price_timestamp,
  p.provider_polled_at,
  p.captured_at,
  json_set(p.raw_quote,'$.fixture_scope','global'),
  p.mapped_market,
  p.mapped_selection
FROM provider_odds p
INNER JOIN matches m ON m.id=p.match_id AND m.owner_id=p.owner_id
WHERE p.provider='PropLine'
  AND p.provider_fixture_id IS NOT NULL AND TRIM(p.provider_fixture_id)<>''
  AND p.bookmaker IS NOT NULL AND TRIM(p.bookmaker)<>''
  AND p.mapped_market='1X2'
  AND p.mapped_selection IN ('1','X','2')
  AND p.phase='prematch'
  AND p.suspended=0
  AND p.odds>1 AND p.odds<=1000
  AND p.price_timestamp IS NOT NULL
  AND julianday(p.price_timestamp) IS NOT NULL
  AND p.provider_polled_at IS NOT NULL
  AND julianday(p.provider_polled_at) IS NOT NULL
  AND p.captured_at IS NOT NULL
  AND julianday(p.captured_at) IS NOT NULL
  AND json_valid(p.raw_quote)=1
  AND json_extract(p.raw_quote,'$.source')='PropLine free soccer odds API'
  AND json_extract(p.raw_quote,'$.source_url')='https://prop-line.com/soccer-odds-api'
  AND json_extract(p.raw_quote,'$.event_id')=p.provider_fixture_id
  AND julianday(json_extract(p.raw_quote,'$.source_timestamps.outcome.last_seen_at'))=julianday(p.price_timestamp)
  AND julianday(p.captured_at)>=julianday(p.price_timestamp)
  AND julianday(p.provider_polled_at)<=julianday(m.kickoff_at)
  AND julianday(p.captured_at)<=julianday(m.kickoff_at)
  AND julianday(m.kickoff_at) IS NOT NULL
  AND julianday(p.price_timestamp)<=julianday(m.kickoff_at)
  AND julianday(p.price_timestamp)>=julianday(m.kickoff_at,'-14 days')
  AND lower(trim(m.country))<>'egypt';

-- The first qualifying quote is the immutable research record. Later scans can add
-- new bookmaker/fixture/selection keys, but cannot rewrite or delete an archived row.
CREATE TRIGGER IF NOT EXISTS global_prematch_quote_snapshots_no_update
BEFORE UPDATE ON global_prematch_quote_snapshots
BEGIN
  SELECT RAISE(ABORT, 'GLOBAL_PREMATCH_QUOTE_SNAPSHOT_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS global_prematch_quote_snapshots_no_delete
BEFORE DELETE ON global_prematch_quote_snapshots
BEGIN
  SELECT RAISE(ABORT, 'GLOBAL_PREMATCH_QUOTE_SNAPSHOT_IMMUTABLE');
END;
