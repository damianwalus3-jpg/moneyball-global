-- Align the EUROPA latest-prematch observation window with its partition
-- and recency ordering so D1 can rank only the selected owner's fixture rows.
-- The index is additive; immutable observation records are not modified.
CREATE INDEX IF NOT EXISTS provider_odds_observations_owner_match_latest_idx
  ON provider_odds_observations(
    owner_id,
    match_id,
    mapped_market,
    mapped_selection,
    bookmaker,
    provider,
    provider_polled_at DESC,
    captured_at DESC,
    price_timestamp DESC,
    observation_id DESC
  );
