-- Speed up authenticated GLOBAL G3 recovery of pre-captured quotes
-- when the imported history row has a different internal match ID.
CREATE INDEX IF NOT EXISTS provider_odds_owner_provider_fixture_idx
  ON provider_odds(owner_id, provider, provider_fixture_id);
