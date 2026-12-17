-- Durable, non-sensitive execution history for the Cloudflare D1 results scheduler.
CREATE TABLE IF NOT EXISTS moneyball_result_sync_runs (
  id TEXT PRIMARY KEY,
  scheduled_at TEXT NOT NULL,
  completed_at TEXT,
  status TEXT NOT NULL,
  due_matches INTEGER NOT NULL DEFAULT 0,
  provider_dates_requested INTEGER NOT NULL DEFAULT 0,
  verified_results_saved INTEGER NOT NULL DEFAULT 0,
  void_fixtures INTEGER NOT NULL DEFAULT 0,
  predictions_settled INTEGER NOT NULL DEFAULT 0,
  coupons_settled INTEGER NOT NULL DEFAULT 0,
  provider_errors TEXT,
  summary TEXT
);
CREATE INDEX IF NOT EXISTS moneyball_result_sync_runs_time_idx
  ON moneyball_result_sync_runs(scheduled_at DESC);
