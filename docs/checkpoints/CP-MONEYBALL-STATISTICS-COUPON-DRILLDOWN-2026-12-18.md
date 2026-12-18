# MONEYBALL — statistics coupon drilldown checkpoint

Date: 2026-12-18 (Europe/Brussels)

## Goal
Allow a user to open the exact MAIN, MEGA, EXTRA, JACKPOT, TEST or historical OTHER coupons directly from their statistics cards.

## Implementation
- Each non-empty statistics group displays a clear "Zobacz kupony" button; an empty group remains visibly disabled.
- The button opens the existing authenticated /kupony route using validated TanStack Router search parameters.
- The coupon page initializes its exact type filter from the link and changes the date filter to "all", so older coupons are not hidden by the page's ordinary yesterday default.
- When opened from a type card, the page scrolls to the saved coupon list after its existing D1 query resolves.
- The existing coupon page renders every leg with fixture, market, selection, stored odds, outcome/settlement status, combined odds, stake and gross return. No duplicate data loader or API provider call is added.
- Navigation parameters are normalized and allowlisted; invalid query values fall back to the existing normal page defaults.
- Normal direct navigation to /kupony retains its previous default filters: yesterday and all types.
- Existing Panel links and the Statistics full-history link now pass explicit default search parameters, preserving their previous behavior after the route gained required validated search.

## Data and safety
- Read-only navigation only. No coupon, prediction, result or bankroll row is changed.
- No database migrations or API-Football requests.

## Validation
- Added unit tests for allowed type/date combinations, default behavior, case normalization and invalid query values.
- Initial CI correctly caught the router's required-search typing in the existing Panel links; all five Panel links and the full-history link were updated with explicit defaults. Re-run full Moneyball CI on the latest branch head before merge.
- Full Moneyball CI and Cloudflare deployment are pending.
