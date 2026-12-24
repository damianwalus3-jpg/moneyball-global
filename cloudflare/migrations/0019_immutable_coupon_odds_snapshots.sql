-- Preserve the exact bookmaker price evidence copied into each D1 coupon leg.
-- Existing coupon odds are not rewritten; new metadata is populated only on new coupon legs.

ALTER TABLE coupon_legs ADD COLUMN odds_source TEXT;
ALTER TABLE coupon_legs ADD COLUMN odds_bookmaker TEXT;
ALTER TABLE coupon_legs ADD COLUMN odds_quote_id TEXT;
ALTER TABLE coupon_legs ADD COLUMN odds_captured_at TEXT;
ALTER TABLE coupon_legs ADD COLUMN odds_provider_polled_at TEXT;
ALTER TABLE coupon_legs ADD COLUMN odds_price_timestamp TEXT;
ALTER TABLE coupon_legs ADD COLUMN odds_source_url TEXT;
ALTER TABLE coupon_legs ADD COLUMN odds_snapshot_policy TEXT;

-- Once a leg has a price, its price and evidence are permanent.
-- A legacy leg with NULL odds may receive its first valid quote once.
-- Settlement is still allowed to change status/result_status.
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

-- Once a prediction has a first locked bookmaker price, its legacy odds column is immutable.
CREATE TRIGGER IF NOT EXISTS predictions_locked_odds_immutable
BEFORE UPDATE OF odds ON predictions
WHEN CASE WHEN json_valid(OLD.data_coverage)
  THEN json_extract(OLD.data_coverage, '$.odds_locked') = 1
  ELSE 0 END
  AND OLD.odds IS NOT NULL
  AND NEW.odds IS NOT OLD.odds
BEGIN
  SELECT RAISE(ABORT, 'PREDICTION_ODDS_LOCK_IMMUTABLE');
END;

-- For GLOBAL, the first confirmed exact-market quote is the immutable decision price.
-- Later scans may add analysis metadata/options, but may not replace its identity or price.
CREATE TRIGGER IF NOT EXISTS predictions_global_decision_quote_immutable
BEFORE UPDATE OF data_coverage ON predictions
WHEN CASE WHEN json_valid(OLD.data_coverage) THEN
    json_extract(OLD.data_coverage, '$.global_analysis_only') = 1
    AND json_extract(OLD.data_coverage, '$.decision_quote_status') = 'FRESH_CONFIRMED'
    AND json_extract(OLD.data_coverage, '$.decision_quote_id') IS NOT NULL
  ELSE 0 END
  AND CASE WHEN json_valid(NEW.data_coverage) THEN
    json_extract(NEW.data_coverage, '$.decision_quote_status') IS NOT 'FRESH_CONFIRMED'
    OR json_extract(NEW.data_coverage, '$.decision_quote_id') IS NOT json_extract(OLD.data_coverage, '$.decision_quote_id')
    OR json_extract(NEW.data_coverage, '$.decision_quote_odds') IS NOT json_extract(OLD.data_coverage, '$.decision_quote_odds')
    OR json_extract(NEW.data_coverage, '$.decision_quote_source') IS NOT json_extract(OLD.data_coverage, '$.decision_quote_source')
    OR json_extract(NEW.data_coverage, '$.decision_quote_bookmaker') IS NOT json_extract(OLD.data_coverage, '$.decision_quote_bookmaker')
    OR json_extract(NEW.data_coverage, '$.decision_quote_market') IS NOT json_extract(OLD.data_coverage, '$.decision_quote_market')
    OR json_extract(NEW.data_coverage, '$.decision_quote_selection') IS NOT json_extract(OLD.data_coverage, '$.decision_quote_selection')
    OR json_extract(NEW.data_coverage, '$.decision_quote_captured_at') IS NOT json_extract(OLD.data_coverage, '$.decision_quote_captured_at')
    OR json_extract(NEW.data_coverage, '$.decision_quote_provider_polled_at') IS NOT json_extract(OLD.data_coverage, '$.decision_quote_provider_polled_at')
    OR json_extract(NEW.data_coverage, '$.decision_quote_price_timestamp') IS NOT json_extract(OLD.data_coverage, '$.decision_quote_price_timestamp')
    OR json_extract(NEW.data_coverage, '$.decision_quote_phase') IS NOT json_extract(OLD.data_coverage, '$.decision_quote_phase')
    OR json_extract(NEW.data_coverage, '$.decision_quote_suspended') IS NOT json_extract(OLD.data_coverage, '$.decision_quote_suspended')
  ELSE 1 END
BEGIN
  SELECT RAISE(ABORT, 'GLOBAL_DECISION_QUOTE_IMMUTABLE');
END;
