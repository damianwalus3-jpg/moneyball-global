-- One-time owner-approved pairing codes for adding a second device without Supabase Auth.
CREATE TABLE IF NOT EXISTS moneyball_device_pairing_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  consumed_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS moneyball_device_pairing_codes_user_expiry_idx
  ON moneyball_device_pairing_codes(user_id, expires_at);

CREATE INDEX IF NOT EXISTS moneyball_device_pairing_codes_expiry_idx
  ON moneyball_device_pairing_codes(expires_at);
