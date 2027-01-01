-- Keep the authenticated coupon page ledger aggregate selective by owner,
-- coupon and transaction kind instead of scanning the owner's full ledger.
-- This is an additive, data-preserving index used by /api/d1/coupon-page-data.
CREATE INDEX IF NOT EXISTS bankroll_owner_coupon_type_idx
  ON bankroll_transactions(owner_id, coupon_id, transaction_type)
  WHERE coupon_id IS NOT NULL;
