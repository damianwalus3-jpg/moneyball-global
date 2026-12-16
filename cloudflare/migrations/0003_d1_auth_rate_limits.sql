-- D1 auth protection: short rolling windows keyed by hashed IP and identity.
CREATE TABLE IF NOT EXISTS moneyball_auth_attempts (
  bucket_hash TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  window_started_at INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS moneyball_auth_attempts_updated_idx
  ON moneyball_auth_attempts(updated_at);
