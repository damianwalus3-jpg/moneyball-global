-- Store independent API-Football forecasts per fixture, not inside a Moneyball pick.
-- A provider forecast must remain visible even when Moneyball has no qualifying pick
-- or has already recorded an unpriced/rejected selection for the same match.

CREATE TABLE IF NOT EXISTS api_football_forecasts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  external_fixture_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'API_FOOTBALL_PRO',
  status TEXT NOT NULL CHECK (status IN ('available', 'no_data')),
  captured_at TEXT NOT NULL,
  winner_id INTEGER,
  winner_name TEXT,
  winner_comment TEXT,
  home_percent REAL CHECK (home_percent IS NULL OR (home_percent >= 0 AND home_percent <= 100)),
  draw_percent REAL CHECK (draw_percent IS NULL OR (draw_percent >= 0 AND draw_percent <= 100)),
  away_percent REAL CHECK (away_percent IS NULL OR (away_percent >= 0 AND away_percent <= 100)),
  win_or_draw INTEGER CHECK (win_or_draw IS NULL OR win_or_draw IN (0,1)),
  under_over TEXT,
  home_goals TEXT,
  away_goals TEXT,
  advice TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(owner_id, match_id, source)
);

CREATE INDEX IF NOT EXISTS api_football_forecasts_owner_match_idx
  ON api_football_forecasts(owner_id, match_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS api_football_forecasts_fixture_idx
  ON api_football_forecasts(external_fixture_id, source, captured_at DESC);
