-- Restrict the EUROPA evidence refresh to the only prediction model it rebuilds.
-- The partial index excludes settled, verified, GLOBAL and legacy model rows so
-- the owner/match lookup touches only current pending EUROPA Poisson predictions.
CREATE INDEX IF NOT EXISTS predictions_europe_pending_model_idx
ON predictions(owner_id, match_id, created_at, id)
WHERE model_version = 'MONEYBALL D1 POISSON 1.0'
  AND settlement_status = 'pending'
  AND verified = 0;
