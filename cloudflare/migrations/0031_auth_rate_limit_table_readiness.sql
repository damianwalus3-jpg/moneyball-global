-- Ensure the owner password-login rate-limit table exists in production D1.
-- This is idempotent and safe to apply across all four production shards.
CREATE TABLE IF NOT EXISTS moneyball_auth_attempts (
  bucket_hash TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  window_started_at INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
