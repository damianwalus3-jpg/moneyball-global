# Coupon-type financial outcome statistics

Date: 2026-12-20 (Europe/Brussels)

## Current implementation

The authenticated Statistics page separates MAIN, MEGA, JACKPOT, TADZIA and TEST.
Each type card displays:
- actual gross payouts from won coupons;
- actual refunds from void/cancelled coupons, separately from winnings;
- total actual returns/refunds and settled stakes;
- net profit/loss and ROI;
- positive, negative, breakeven or insufficient-data state.

## Financial source of truth

Money already paid is sourced from owner-scoped `bankroll_transactions` rows where `transaction_type='return'` and `coupon_id` identifies the coupon.

The coupons endpoint returns the count and total amount of these return transactions for each coupon. The Statistics calculation deliberately does **not** substitute `coupons.potential_return` for actual cash received.

- For a won coupon, exactly one positive/zero-valid return transaction is required; that value is gross winnings (including the returned stake).
- For a lost coupon, no return transaction is expected; the full stake is a loss.
- For void/cancelled coupons, one return transaction is treated as a stake refund and displayed separately from winnings. These rows offset the stake in net profit but do not enter hit rate.
- A zero-stake void/cancelled coupon may have no return transaction.
- PAPER coupons are excluded from official financial totals.
- Pending coupons are excluded from settled finance.
- Missing stakes or required return transactions make net profit and ROI unavailable rather than estimated.

Definitions:
- Gross winnings = actual recorded returns from won coupons.
- Refunds = actual recorded returns from void/cancelled coupons.
- Total returned = gross winnings + refunds.
- Net profit = total actual returned − settled stakes.
- ROI = net profit ÷ settled stakes × 100.
- Hit rate remains won ÷ (won + lost); pending, void and cancelled statuses are excluded.

## Data safety

- Read-only reporting: no coupon, bankroll, settlement or historical user data is modified.
- No D1 migration or external provider request is needed.
- The query is scoped to the authenticated owner.
- Existing coupon creation rules and virtual stakes are unchanged.

## Verification

This checkpoint describes the intended corrected implementation. It becomes a live-production checkpoint only after PR CI and the Cloudflare deployment/health checks pass.
