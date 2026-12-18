# MONEYBALL — Separate coupon statistics by type

Date: 2026-12-18 (Europe/Brussels)

## Requested behaviour
Each coupon type must have independent statistics, rather than a single combined monthly performance history.

## Implementation
- Keep exact groups: MAIN, MEGA, EXTRA, JACKPOT, TEST and OTHER.
- EXTRA is not folded into MEGA.
- Every type card now has its own total, settled count, wins, losses, pending, void/cancelled, hit rate, ROI, net result, missing-finance warning and six-month settlement hit-rate trend.
- Remove the combined all-types monthly trend from the coupon section; monthly performance is shown within the relevant type's own card.
- Add a unit test proving exact type grouping and no cross-contamination.
- Each monthly trend is calculated only from coupons in that exact type group; no all-types trend is used as a substitute.

## Data integrity
- Statistics use stored coupon rows and raw coupon_type.
- No changes to stakes, settlement, bankroll, or database schema.
- The all-types headline summary remains as a portfolio overview, but all detailed performance metrics and monthly trends are separated by coupon type.

## Validation
CI, TypeScript, build and Cloudflare production deployment must pass before claiming this change is live.
