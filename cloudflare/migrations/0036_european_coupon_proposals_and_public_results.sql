-- Europe-only proposal storage and CC BY 4.0 public historical results.
-- Proposals are analytical drafts only: they never store prices, EV, stake, payout or wallet transactions.
CREATE TABLE IF NOT EXISTS coupon_proposals (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  scan_run_id TEXT,
  target_date TEXT NOT NULL,
  proposal_type TEXT NOT NULL CHECK (proposal_type IN ('MAIN','MEGA','JACKPOT','TADZIA')),
  status TEXT NOT NULL DEFAULT 'WAITING_FOR_ODDS' CHECK (status IN ('WAITING_FOR_ODDS','PROMOTED','EXPIRED','CANCELLED')),
  target_legs INTEGER NOT NULL CHECK (target_legs IN (1,3)),
  fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  UNIQUE(owner_id,target_date,proposal_type,fingerprint)
);

CREATE INDEX IF NOT EXISTS coupon_proposals_owner_date_status_idx
ON coupon_proposals(owner_id,target_date,status,expires_at);

CREATE TABLE IF NOT EXISTS coupon_proposal_legs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL REFERENCES coupon_proposals(id) ON DELETE CASCADE,
  leg_number INTEGER NOT NULL CHECK (leg_number BETWEEN 1 AND 3),
  prediction_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  market TEXT NOT NULL CHECK (market IN ('1X2','DOUBLE_CHANCE','GOALS')),
  selection TEXT NOT NULL,
  raw_probability REAL NOT NULL CHECK (raw_probability > 65 AND raw_probability <= 100),
  calibrated_probability REAL NOT NULL CHECK (calibrated_probability > 65 AND calibrated_probability <= 100),
  home_history_matches INTEGER NOT NULL CHECK (home_history_matches >= 10),
  away_history_matches INTEGER NOT NULL CHECK (away_history_matches >= 10),
  model_coverage_percent REAL NOT NULL CHECK (model_coverage_percent >= 55 AND model_coverage_percent <= 100),
  model_version TEXT NOT NULL,
  kickoff_at TEXT NOT NULL,
  home_team TEXT NOT NULL,
  away_team TEXT NOT NULL,
  competition TEXT NOT NULL,
  country TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(owner_id,proposal_id,leg_number),
  UNIQUE(owner_id,proposal_id,prediction_id)
);

CREATE INDEX IF NOT EXISTS coupon_proposal_legs_owner_proposal_idx
ON coupon_proposal_legs(owner_id,proposal_id,leg_number);

CREATE INDEX IF NOT EXISTS coupon_proposal_legs_owner_prediction_idx
ON coupon_proposal_legs(owner_id,prediction_id);

CREATE TABLE IF NOT EXISTS mb_european_public_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  league_key TEXT NOT NULL,
  country TEXT NOT NULL,
  competition TEXT NOT NULL,
  season INTEGER NOT NULL CHECK (season >= 2024),
  season_label TEXT NOT NULL,
  kickoff_at TEXT NOT NULL,
  status_short TEXT NOT NULL DEFAULT 'FT' CHECK (status_short = 'FT'),
  home_team TEXT NOT NULL,
  away_team TEXT NOT NULL,
  fulltime_home INTEGER NOT NULL CHECK (fulltime_home >= 0),
  fulltime_away INTEGER NOT NULL CHECK (fulltime_away >= 0),
  halftime_home INTEGER,
  halftime_away INTEGER,
  source_name TEXT NOT NULL DEFAULT 'Football Results Dataset by ddevetak',
  source_license TEXT NOT NULL DEFAULT 'CC BY 4.0',
  source_url TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  UNIQUE(league_key,season_label,kickoff_at,home_team,away_team)
);

CREATE INDEX IF NOT EXISTS mb_european_public_results_country_season_kickoff_idx
ON mb_european_public_results(country,season,kickoff_at);

CREATE INDEX IF NOT EXISTS mb_european_public_results_country_team_kickoff_idx
ON mb_european_public_results(country,home_team,away_team,kickoff_at);
