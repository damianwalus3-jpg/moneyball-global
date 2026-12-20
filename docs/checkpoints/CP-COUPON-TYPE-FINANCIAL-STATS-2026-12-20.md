# Coupon-type financial outcome statistics

Date: 2026-12-20 (Europe/Brussels)

## Change

The authenticated Statistics page now reports financial totals separately for each active coupon type:
- MAIN
- MEGA
- JACKPOT
- TADZIA
- TEST

Each card displays gross payouts from winning coupons, settled stakes, net profit/loss, ROI, and a clear positive/negative/breakeven/insufficient-data label.

## Financial definitions

- Gross payout is the stored settled winning coupon `potential_return`. It includes the original stake, so it is a return amount, not pure profit.
- Settled stakes include only coupons with a decisive result (`won` or `lost`).
- Net profit is gross payouts minus the stakes of all decisive coupons. A lost coupon contributes a full stake loss; a won coupon contributes payout minus its stake.
- Void and cancelled coupons do not count as wins, losses, gross winning payouts or risked stakes because their stakes are refunded.
- When any decisive coupon is missing a required stake or winning payout, the financial totals for that coupon type are shown as unavailable rather than estimated.
- Pending coupons do not enter settled financial totals.

## Scope and data safety

- Uses existing owner-scoped D1 coupon records and the existing per-type Statistics grouping.
- No D1 schema migration, new API provider request, coupon write, bankroll transaction, settlement or historical-data rewrite.
- Existing win-rate denominator, P>65%, EV>=+3%, bookmaker freshness and coupon construction rules are unchanged.
- The display is descriptive accounting of recorded virtual coupons, not evidence of future profitability.

## Verification

- Added unit coverage distinguishing gross winning payout from net profit and ensuring void/cancelled refunds are not counted as wins.
- Full Moneyball CI and Cloudflare production deployment must pass before this checkpoint is considered live.
