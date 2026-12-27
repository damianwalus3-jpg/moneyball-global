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
