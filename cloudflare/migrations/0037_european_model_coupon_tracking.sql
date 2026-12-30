-- Store probability-first analytical coupons independently from odds-waiting proposals.
-- Model-tracking rows never carry prices, EV, stake, payout or wallet transactions.
ALTER TABLE coupon_proposals
ADD COLUMN tracking_mode TEXT NOT NULL DEFAULT 'WAITING_FOR_ODDS'
CHECK (tracking_mode IN ('WAITING_FOR_ODDS','MODEL_TRACKING'));

CREATE INDEX IF NOT EXISTS coupon_proposals_owner_tracking_date_idx
ON coupon_proposals(owner_id,tracking_mode,target_date,status);
