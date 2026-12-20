# MONEYBALL — coupon retry keeps alternate market selections

Date: 2026-12-20 (Europe/Brussels)

## Problem

The daily automatic coupon generator can hold multiple eligible predictions for the same fixture (for example 1X2, Double Chance and Goals). It initially keeps the highest-probability pick per match. When the server rejects that exact prediction because its current quote is missing/stale or its EV is below +3%, the retry path previously added the entire match ID to a rejection set.

That caused every alternative market prediction for the same fixture to be discarded, even when another market could have a fresh confirmed quote and satisfy the same EV gate.

## Change

- Added `isCouponCandidateAvailable` to distinguish prediction-scoped rejections from fixture-scoped rejections.
- Current quote, freshness, expected-value and prediction-level failures reject only the exact prediction ID.
- Server match eligibility failures still reject the complete fixture.
- Already-used fixtures remain excluded across all coupon groups, preserving one use per match.
- Added regression tests for alternate-market fallback and fixture-level exclusions.

## Preserved production gates

- Probability strictly greater than 65%.
- Fresh confirmed prematch provider quote for the exact match, market and selection.
- Expected value at least +3%.
- European senior-men and Brussels-day/future-kickoff eligibility.
- No repeated match across coupons and no reuse in active pending coupons.
- Existing MAIN / MEGA / JACKPOT construction and fixed €5 virtual stake.
- No real-money bets, no stale/synthetic odds, no probability or stake threshold reductions.

## Verification

- Unit/regression tests added; run status is pending CI.
- This change does not alter model probabilities or the deployed Poisson 730-day settings.
- A production improvement in hit rate is not claimed until actual settled results confirm it.
