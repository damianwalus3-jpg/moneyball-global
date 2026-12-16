-- MONEYBALL GLOBAL D1 compatibility expansion.
-- Additive only: does not rewrite, delete, or import user records.

ALTER TABLE predictions ADD COLUMN decision_status TEXT;
ALTER TABLE predictions ADD COLUMN source_class TEXT;
ALTER TABLE coupons ADD COLUMN source_class TEXT;

CREATE TABLE IF NOT EXISTS moneyball_tracker_categories (
  id TEXT PRIMARY KEY,
  owner_id TEXT REFERENCES app_users(id),
  category_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  description TEXT,
  category_group TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0,1)),
  include_in_official_finance INTEGER NOT NULL DEFAULT 0 CHECK (include_in_official_finance IN (0,1)),
  created_at TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))
);
CREATE INDEX IF NOT EXISTS tracker_categories_owner_order_idx
  ON moneyball_tracker_categories(owner_id, is_active, sort_order);

CREATE TABLE IF NOT EXISTS moneyball_tracker_category_aliases (
  id TEXT PRIMARY KEY,
  source_table TEXT NOT NULL,
  source_value TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES moneyball_tracker_categories(id),
  created_at TEXT NOT NULL,
  UNIQUE(source_table, source_value)
);
CREATE INDEX IF NOT EXISTS tracker_alias_category_idx
  ON moneyball_tracker_category_aliases(category_id);

CREATE TABLE IF NOT EXISTS moneyball_tracker_source_audit (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES app_users(id),
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  previous_source_class TEXT,
  new_source_class TEXT NOT NULL,
  note TEXT,
  changed_by TEXT NOT NULL,
  changed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tracker_source_audit_owner_time_idx
  ON moneyball_tracker_source_audit(owner_id, changed_at);

CREATE TABLE IF NOT EXISTS moneyball_jackpot_entries (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES app_users(id),
  sequence_no INTEGER NOT NULL,
  coupon_id TEXT NOT NULL REFERENCES coupons(id),
  title TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(owner_id, sequence_no)
);
CREATE INDEX IF NOT EXISTS jackpot_owner_sequence_idx
  ON moneyball_jackpot_entries(owner_id, sequence_no);

CREATE TABLE IF NOT EXISTS moneyball_prediction_scan_state (
  owner_id TEXT NOT NULL REFERENCES app_users(id),
  scan_date TEXT NOT NULL,
  cursor_kickoff_at TEXT,
  cursor_match_id TEXT,
  lease_token TEXT,
  lease_until TEXT,
  status TEXT NOT NULL DEFAULT 'idle',
  last_started_at TEXT,
  last_completed_at TEXT,
  next_scan_at TEXT,
  batches_completed INTEGER NOT NULL DEFAULT 0,
  fixtures_processed INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(owner_id, scan_date)
);
CREATE INDEX IF NOT EXISTS prediction_scan_state_next_idx
  ON moneyball_prediction_scan_state(next_scan_at, status);

CREATE TABLE IF NOT EXISTS moneyball_reschedule_sync_state (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  last_checked_at TEXT
);

CREATE TABLE IF NOT EXISTS moneyball_provider_cache (
  owner_id TEXT NOT NULL REFERENCES app_users(id),
  cache_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  fetched_at TEXT,
  expires_at TEXT NOT NULL,
  refreshing_until TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(owner_id, cache_key)
);
CREATE INDEX IF NOT EXISTS provider_cache_expiry_idx
  ON moneyball_provider_cache(expires_at);
