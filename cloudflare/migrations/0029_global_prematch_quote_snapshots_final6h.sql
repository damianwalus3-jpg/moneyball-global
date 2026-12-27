-- Immutable first-seen market snapshots specifically inside the verified final six-hour
-- pre-match window. V1 snapshots remain untouched, but are not accepted as G3 evidence
-- unless they can be copied into this qualified evidence table.
CREATE TABLE IF NOT EXISTS global_prematch_quote_snapshots_v2 (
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
  snapshot_window TEXT NOT NULL CHECK (snapshot_window = 'FINAL_6H_PREMATCH'),
  UNIQUE (
    owner_id,
    match_id,
    provider,
    provider_fixture_id,
    bookmaker,
    mapped_market,
    mapped_selection,
    snapshot_window
  )
);

CREATE INDEX IF NOT EXISTS global_prematch_quote_snapshots_v2_owner_match_idx
  ON global_prematch_quote_snapshots_v2(owner_id, match_id, captured_at);

CREATE INDEX IF NOT EXISTS global_prematch_quote_snapshots_v2_owner_fixture_idx
  ON global_prematch_quote_snapshots_v2(owner_id, provider, provider_fixture_id);

-- Migrate only V1 PropLine observations whose source timestamp, API poll and
-- capture time are all within the exact final six-hour pre-kickoff evidence window.
INSERT OR IGNORE INTO global_prematch_quote_snapshots_v2 (
  snapshot_id,owner_id,match_id,provider,provider_fixture_id,bookmaker,odds,suspended,phase,
  price_timestamp,provider_polled_at,captured_at,raw_quote,mapped_market,mapped_selection,snapshot_window
)
SELECT
  s.snapshot_id,s.owner_id,s.match_id,s.provider,s.provider_fixture_id,s.bookmaker,s.odds,s.suspended,s.phase,
  s.price_timestamp,s.provider_polled_at,s.captured_at,
  json_set(s.raw_quote,'$.evidence_window','last_6h_before_kickoff'),
  s.mapped_market,s.mapped_selection,'FINAL_6H_PREMATCH'
FROM global_prematch_quote_snapshots s
INNER JOIN matches m ON m.id=s.match_id AND m.owner_id=s.owner_id
WHERE s.provider='PropLine'
  AND json_valid(s.raw_quote)=1
  AND json_extract(s.raw_quote,'$.fixture_scope')='global'
  AND json_extract(s.raw_quote,'$.source')='PropLine free soccer odds API'
  AND julianday(json_extract(s.raw_quote,'$.source_timestamps.outcome.last_seen_at'))=julianday(s.price_timestamp)
  AND julianday(s.price_timestamp)<=julianday(m.kickoff_at)
  AND julianday(s.price_timestamp)>=julianday(m.kickoff_at,'-6 hours')
  AND julianday(s.provider_polled_at)<=julianday(m.kickoff_at)
  AND julianday(s.captured_at)<=julianday(m.kickoff_at)
  AND lower(trim(m.country))<>'egypt';

CREATE TRIGGER IF NOT EXISTS global_prematch_quote_snapshots_v2_no_update
BEFORE UPDATE ON global_prematch_quote_snapshots_v2
BEGIN
  SELECT RAISE(ABORT, 'GLOBAL_PREMATCH_QUOTE_SNAPSHOT_V2_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS global_prematch_quote_snapshots_v2_no_delete
BEFORE DELETE ON global_prematch_quote_snapshots_v2
BEGIN
  SELECT RAISE(ABORT, 'GLOBAL_PREMATCH_QUOTE_SNAPSHOT_V2_IMMUTABLE');
END;
