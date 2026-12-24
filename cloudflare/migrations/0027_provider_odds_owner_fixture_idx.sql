-- Recover historical GLOBAL 1X2 quotes by their original API-Football fixture ID.
-- MoviOdds stores API-Football's fixture.id in provider_odds.provider_fixture_id.
CREATE INDEX IF NOT EXISTS provider_odds_owner_provider_fixture_idx
  ON provider_odds(owner_id, provider, provider_fixture_id);
