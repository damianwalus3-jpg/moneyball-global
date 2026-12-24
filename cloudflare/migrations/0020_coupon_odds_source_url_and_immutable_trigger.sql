-- Add the original source URL to the immutable coupon quote evidence.
-- Migration 0019 is already applied in production and is intentionally not edited.
ALTER TABLE coupon_legs ADD COLUMN odds_source_url TEXT;

-- Recreate the coupon-leg price trigger to allow a one-time fill for legacy NULL odds,
-- while freezing every non-NULL first price and all associated bookmaker metadata.
DROP TRIGGER IF EXISTS coupon_legs_odds_snapshot_immutable;
CREATE TRIGGER IF NOT EXISTS coupon_legs_odds_snapshot_immutable
BEFORE UPDATE OF odds, odds_source, odds_bookmaker, odds_quote_id, odds_captured_at,
  odds_provider_polled_at, odds_price_timestamp, odds_source_url, odds_snapshot_policy
ON coupon_legs
WHEN OLD.odds IS NOT NULL AND (
  NEW.odds IS NOT OLD.odds
  OR NEW.odds_source IS NOT OLD.odds_source
  OR NEW.odds_bookmaker IS NOT OLD.odds_bookmaker
  OR NEW.odds_quote_id IS NOT OLD.odds_quote_id
  OR NEW.odds_captured_at IS NOT OLD.odds_captured_at
  OR NEW.odds_provider_polled_at IS NOT OLD.odds_provider_polled_at
  OR NEW.odds_price_timestamp IS NOT OLD.odds_price_timestamp
  OR NEW.odds_source_url IS NOT OLD.odds_source_url
  OR NEW.odds_snapshot_policy IS NOT OLD.odds_snapshot_policy
)
BEGIN
  SELECT RAISE(ABORT, 'COUPON_ODDS_SNAPSHOT_IMMUTABLE');
END;
