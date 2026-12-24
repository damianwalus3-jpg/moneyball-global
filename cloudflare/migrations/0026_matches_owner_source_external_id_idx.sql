-- Resolve API-Football history-import targets to the previously scanned
-- canonical ODDS match row without scanning the provider_odds archive.
CREATE INDEX IF NOT EXISTS matches_owner_source_external_id_idx
  ON matches(owner_id, source, external_id);
