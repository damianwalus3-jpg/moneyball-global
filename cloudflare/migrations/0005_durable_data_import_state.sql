-- Durable cursor for staged imports that exceed the D1 free daily write allowance.
CREATE TABLE IF NOT EXISTS moneyball_import_state (
  dataset TEXT PRIMARY KEY,
  last_id TEXT,
  imported_rows INTEGER NOT NULL DEFAULT 0,
  expected_rows INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  updated_at TEXT NOT NULL
);
