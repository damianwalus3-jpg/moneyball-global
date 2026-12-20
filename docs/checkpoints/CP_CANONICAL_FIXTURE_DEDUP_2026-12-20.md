# Moneyball — canonical fixture deduplication across daily coupons
Date: 2026-12-20 (Europe/Brussels)

## User-visible defect
Android screenshots of the 20 December daily package show the same real fixtures repeated across separately saved coupons:
- Uta Arad – Universitatea Cluj appears in MEGA #1 and MEGA #2.
- Celta Vigo – Atlético Madrid appears in MEGA #2 and JACKPOT #1.

The generator tracked provider-specific `match_id` values only. When one real fixture was imported under different provider IDs, the existing no-repeat sets did not recognize the alias. The D1 endpoint also validated duplicates only inside each individual create request, while MAIN, MEGA and JACKPOT are written in separate requests.

## Fix
- Added one canonical fixture key based on Brussels match date, normalized home/away names and gender. Existing import deduplication uses the same helper.
- The daily client generator tracks used, active and already-created-today fixtures by canonical fixture key.
- Alternate market predictions remain available during quote/EV retries until a fixture is actually used or rejected at fixture scope.
- The authenticated D1 coupon write endpoint checks selected fixtures against existing active coupons and all same-day MONEYBALL AUTO coupons before writing a new group.
- The client recognizes duplicate-fixture rejection and excludes all provider aliases of that real fixture before retrying.

## Regression coverage
- Different provider IDs and accented/non-accented team names resolve to the same canonical fixture.
- A candidate alias is blocked when that fixture is already reserved.
- Existing within-request deduplication remains in place.
- Full CI and production deployment required before the fix is considered live.

## Scope / safety
- Does not change Poisson model parameters, probability calibration, P > 65%, EV >= +3%, quote freshness, bookmaker policy, jackpot odds target, coupon counts, €5 virtual stake or settlement.
- Does not edit existing coupon rows or bankroll entries.
- No hit-rate uplift is claimed; the fix prevents duplicated exposure to the same real match across separate coupons.
- If there are insufficient distinct real fixtures, the generator must stop/retry safely rather than silently reuse an alias.
