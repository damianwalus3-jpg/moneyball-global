# MONEYBALL — statistics coupon drilldown checkpoint

Date: 2026-12-18 (Europe/Brussels)

## Goal
Allow the user to open MAIN, MEGA, EXTRA, JACKPOT, TEST or historical OTHER coupons directly from Statistics.

## Implementation
- Each non-empty Statistics group displays a clear "Zobacz kupony" button; empty groups remain visibly disabled.
- The button opens the existing authenticated /kupony route with a validated exact type filter and couponDate=all.
- The latest coupon-page behavior is preserved, including clickable overview cards for all / in-play / won / lost coupons.
- After the existing D1 coupon-page query resolves, a Statistics deep link scrolls to the saved coupon list.
- The existing coupon page renders every leg with fixture, market, selection, stored odds, outcome/settlement status, combined odds, stake and gross return.
- Existing Panel links pass explicit default search values (all types, yesterday); the Statistics full-history link passes all types and all dates.
- Navigation parameters are normalized and allowlisted. Normal direct /kupony navigation retains its previous defaults.

## Data and safety
- Read-only navigation/UI change only. No coupon, prediction, result or bankroll row is modified.
- No D1 migrations, schema changes or API-Football requests.

## Validation
- Unit tests cover allowed type/date combinations, default behavior, case normalization and invalid values.
- Full Moneyball CI and Cloudflare deployment pending.
