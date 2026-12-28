-- Durable, append-only observations of changing provider prices.
-- provider_odds is a refreshable latest-quote cache; this table preserves every
-- distinct timestamped quote observation from the point of this migration onward.
CREATE TABLE IF NOT EXISTS provider_odds_observations (
  observation_id TEXT PRIMARY KEY,
  source_quote_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_fixture_id TEXT,
  bookmaker TEXT NOT NULL,
  sport TEXT,
  market_group_id TEXT,
  market_id TEXT,
  market_name TEXT,
  selection_id TEXT,
  selection_label TEXT,
  selection_side TEXT,
  selection_line TEXT,
  selection_handicap REAL,
  odds REAL NOT NULL CHECK (odds > 1),
  suspended INTEGER NOT NULL DEFAULT 0,
  phase TEXT NOT NULL,
  price_timestamp TEXT,
  provider_polled_at TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  raw_quote TEXT,
  mapped_market TEXT NOT NULL,
  mapped_selection TEXT NOT NULL,
  record_kind TEXT NOT NULL CHECK (record_kind IN ('BASELINE_CACHE','LIVE_OBSERVATION')),
  UNIQUE(owner_id, source_quote_id, captured_at)
);

CREATE INDEX IF NOT EXISTS provider_odds_observations_owner_match_time_idx
  ON provider_odds_observations(owner_id, match_id, captured_at DESC);

CREATE INDEX IF NOT EXISTS provider_odds_observations_owner_market_book_idx
  ON provider_odds_observations(owner_id, match_id, mapped_market, mapped_selection, bookmaker, captured_at DESC);

-- Current cache state is copied for diagnostics but explicitly labelled as a
-- baseline. It is not treated as an historical movement series.
INSERT OR IGNORE INTO provider_odds_observations (
  observation_id,source_quote_id,owner_id,match_id,provider,provider_fixture_id,bookmaker,sport,
  market_group_id,market_id,market_name,selection_id,selection_label,selection_side,selection_line,
  selection_handicap,odds,suspended,phase,price_timestamp,provider_polled_at,captured_at,raw_quote,
  mapped_market,mapped_selection,record_kind
)
SELECT
  lower(hex(randomblob(16))),o.id,o.owner_id,o.match_id,COALESCE(o.provider,'UNKNOWN'),
  o.provider_fixture_id,COALESCE(o.bookmaker,'UNKNOWN'),o.sport,o.market_group_id,o.market_id,o.market_name,
  o.selection_id,o.selection_label,o.selection_side,o.selection_line,o.selection_handicap,o.odds,
  COALESCE(o.suspended,0),COALESCE(o.phase,'prematch'),o.price_timestamp,
  COALESCE(o.provider_polled_at,o.captured_at),o.captured_at,o.raw_quote,
  COALESCE(o.mapped_market,'UNKNOWN'),COALESCE(o.mapped_selection,'UNKNOWN'),'BASELINE_CACHE'
FROM provider_odds o
WHERE o.match_id IS NOT NULL
  AND o.owner_id IS NOT NULL
  AND o.odds>1
  AND o.captured_at IS NOT NULL
  AND TRIM(COALESCE(o.bookmaker,''))<>''
  AND TRIM(COALESCE(o.provider,''))<>''
  AND TRIM(COALESCE(o.mapped_market,''))<>''
  AND TRIM(COALESCE(o.mapped_selection,''))<>'';

CREATE TRIGGER IF NOT EXISTS provider_odds_observations_after_insert
AFTER INSERT ON provider_odds
WHEN NEW.match_id IS NOT NULL
  AND NEW.owner_id IS NOT NULL
  AND NEW.odds>1
  AND NEW.captured_at IS NOT NULL
  AND TRIM(COALESCE(NEW.bookmaker,''))<>''
  AND TRIM(COALESCE(NEW.provider,''))<>''
  AND TRIM(COALESCE(NEW.mapped_market,''))<>''
  AND TRIM(COALESCE(NEW.mapped_selection,''))<>''
BEGIN
  INSERT OR IGNORE INTO provider_odds_observations (
    observation_id,source_quote_id,owner_id,match_id,provider,provider_fixture_id,bookmaker,sport,
    market_group_id,market_id,market_name,selection_id,selection_label,selection_side,selection_line,
    selection_handicap,odds,suspended,phase,price_timestamp,provider_polled_at,captured_at,raw_quote,
    mapped_market,mapped_selection,record_kind
  ) VALUES (
    lower(hex(randomblob(16))),NEW.id,NEW.owner_id,NEW.match_id,COALESCE(NEW.provider,'UNKNOWN'),
    NEW.provider_fixture_id,COALESCE(NEW.bookmaker,'UNKNOWN'),NEW.sport,
    NEW.market_group_id,NEW.market_id,NEW.market_name,NEW.selection_id,NEW.selection_label,
    NEW.selection_side,NEW.selection_line,NEW.selection_handicap,NEW.odds,COALESCE(NEW.suspended,0),
    COALESCE(NEW.phase,'prematch'),NEW.price_timestamp,COALESCE(NEW.provider_polled_at,NEW.captured_at),
    NEW.captured_at,NEW.raw_quote,COALESCE(NEW.mapped_market,'UNKNOWN'),
    COALESCE(NEW.mapped_selection,'UNKNOWN'),'LIVE_OBSERVATION'
  );
END;

CREATE TRIGGER IF NOT EXISTS provider_odds_observations_after_update
AFTER UPDATE OF provider,provider_fixture_id,bookmaker,odds,suspended,phase,price_timestamp,
  provider_polled_at,captured_at,raw_quote,mapped_market,mapped_selection
ON provider_odds
WHEN NEW.match_id IS NOT NULL
  AND NEW.owner_id IS NOT NULL
  AND NEW.odds>1
  AND NEW.captured_at IS NOT NULL
  AND TRIM(COALESCE(NEW.bookmaker,''))<>''
  AND TRIM(COALESCE(NEW.provider,''))<>''
  AND TRIM(COALESCE(NEW.mapped_market,''))<>''
  AND TRIM(COALESCE(NEW.mapped_selection,''))<>''
  AND (
    NEW.odds IS NOT OLD.odds OR
    NEW.price_timestamp IS NOT OLD.price_timestamp OR
    NEW.provider_polled_at IS NOT OLD.provider_polled_at OR
    NEW.captured_at IS NOT OLD.captured_at OR
    NEW.suspended IS NOT OLD.suspended OR
    NEW.phase IS NOT OLD.phase OR
    NEW.bookmaker IS NOT OLD.bookmaker OR
    NEW.provider IS NOT OLD.provider
  )
BEGIN
  INSERT OR IGNORE INTO provider_odds_observations (
    observation_id,source_quote_id,owner_id,match_id,provider,provider_fixture_id,bookmaker,sport,
    market_group_id,market_id,market_name,selection_id,selection_label,selection_side,selection_line,
    selection_handicap,odds,suspended,phase,price_timestamp,provider_polled_at,captured_at,raw_quote,
    mapped_market,mapped_selection,record_kind
  ) VALUES (
    lower(hex(randomblob(16))),NEW.id,NEW.owner_id,NEW.match_id,COALESCE(NEW.provider,'UNKNOWN'),
    NEW.provider_fixture_id,COALESCE(NEW.bookmaker,'UNKNOWN'),NEW.sport,
    NEW.market_group_id,NEW.market_id,NEW.market_name,NEW.selection_id,NEW.selection_label,
    NEW.selection_side,NEW.selection_line,NEW.selection_handicap,NEW.odds,COALESCE(NEW.suspended,0),
    COALESCE(NEW.phase,'prematch'),NEW.price_timestamp,COALESCE(NEW.provider_polled_at,NEW.captured_at),
    NEW.captured_at,NEW.raw_quote,COALESCE(NEW.mapped_market,'UNKNOWN'),
    COALESCE(NEW.mapped_selection,'UNKNOWN'),'LIVE_OBSERVATION'
  );
END;

CREATE TRIGGER IF NOT EXISTS provider_odds_observations_no_update
BEFORE UPDATE ON provider_odds_observations
BEGIN
  SELECT RAISE(ABORT, 'PROVIDER_ODDS_OBSERVATION_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS provider_odds_observations_no_delete
BEFORE DELETE ON provider_odds_observations
BEGIN
  SELECT RAISE(ABORT, 'PROVIDER_ODDS_OBSERVATION_IMMUTABLE');
END;
