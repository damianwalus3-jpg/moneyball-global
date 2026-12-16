-- D1 transactional coupon creation and financial ledger idempotency.
-- Only additive indexes/tables; the imported source records remain unchanged.

-- A coupon may have one official stake and one settlement/refund transaction.
CREATE UNIQUE INDEX IF NOT EXISTS bankroll_coupon_stake_once_idx
  ON bankroll_transactions(coupon_id)
  WHERE coupon_id IS NOT NULL AND transaction_type = 'stake';

CREATE UNIQUE INDEX IF NOT EXISTS bankroll_coupon_return_once_idx
  ON bankroll_transactions(coupon_id)
  WHERE coupon_id IS NOT NULL AND transaction_type = 'return';

-- A single match cannot appear twice in the same coupon, even across a retried API request.
CREATE UNIQUE INDEX IF NOT EXISTS coupon_legs_coupon_match_once_idx
  ON coupon_legs(coupon_id, match_id)
  WHERE match_id IS NOT NULL;

-- Idempotency receipts for atomic coupon batch creation. The receipt and all
-- corresponding coupons/legs/ledger rows are written in one D1 batch transaction.
CREATE TABLE IF NOT EXISTS moneyball_coupon_requests (
  owner_id TEXT NOT NULL REFERENCES app_users(id),
  request_id TEXT NOT NULL,
  coupon_ids TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(owner_id, request_id)
);
CREATE INDEX IF NOT EXISTS moneyball_coupon_requests_created_idx
  ON moneyball_coupon_requests(owner_id, created_at DESC);
