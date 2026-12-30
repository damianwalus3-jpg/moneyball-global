-- Owner-scoped coupon-link probes use both predicates on every read.
-- A composite covering index avoids scanning prediction_id entries across owners
-- during the EUROPA evidence refresh immediately after a large scan.
CREATE INDEX IF NOT EXISTS coupon_legs_owner_prediction_idx
ON coupon_legs(owner_id, prediction_id);
