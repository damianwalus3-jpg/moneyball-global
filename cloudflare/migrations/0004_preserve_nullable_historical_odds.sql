-- Preserve nullable historical odds exactly as they exist in PostgreSQL.
-- The source dataset currently has eight odds_snapshots rows with NULL odds.
-- Rebuild the table additively so the D1 import never invents zero prices.

ALTER TABLE odds_snapshots RENAME TO odds_snapshots_before_nullable_odds;

CREATE TABLE odds_snapshots (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES app_users(id),
  prediction_id TEXT REFERENCES predictions(id),
  bookmaker TEXT,
  odds REAL,
  captured_at TEXT NOT NULL,
  source_url TEXT,
  match_id TEXT REFERENCES matches(id),
  odds_1 REAL,
  odds_x REAL,
  odds_2 REAL,
  odds_1x REAL,
  odds_x2 REAL,
  odds_12 REAL
);

INSERT INTO odds_snapshots (
  id, owner_id, prediction_id, bookmaker, odds, captured_at, source_url,
  match_id, odds_1, odds_x, odds_2, odds_1x, odds_x2, odds_12
)
SELECT
  id, owner_id, prediction_id, bookmaker, odds, captured_at, source_url,
  match_id, odds_1, odds_x, odds_2, odds_1x, odds_x2, odds_12
FROM odds_snapshots_before_nullable_odds;

DROP TABLE odds_snapshots_before_nullable_odds;

CREATE INDEX IF NOT EXISTS odds_snapshots_owner_time_idx
  ON odds_snapshots(owner_id, captured_at);
CREATE INDEX IF NOT EXISTS odds_snapshots_match_time_idx
  ON odds_snapshots(match_id, captured_at);
