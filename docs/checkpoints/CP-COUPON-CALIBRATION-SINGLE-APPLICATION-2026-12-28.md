# CP — single application of coupon market calibration — 2026-12-28

## Objective
Correct a mismatch in the browser-side automatic coupon candidate ranking. The server independently applied the market calibration once to the original Poisson probability, while the browser candidate pipeline calibrated the probability once when building its candidate list and then calibrated that already-adjusted value again during each coupon-type quote/EV assessment.

## Root cause
In `src/routes/_authenticated/mecze.tsx`:
1. Candidate mapping called `calibrateCouponLegProbability(raw P, market, selection, profiles)` and stored the resulting effective probability in `candidate.probability`, alongside `candidate.raw_probability` and `candidate.calibration`.
2. `available(type)` called the same calibration function again using `candidate.probability`, which was already the effective value.
3. The second haircut could reject candidates in browser-side EV assessment even though the authoritative D1 coupon writer recalculated only once from the original prediction probability. It made candidate ranking and server acceptance inconsistent and could reduce eligible coupon supply.

## Change
- Added `getCouponCandidateDecisionProbability` to return the already stored `CouponProbabilityDecision.effective_probability` (or the unadjusted probability when no calibration applies).
- Typed candidate entries with their stored calibration decision.
- Changed `available(type)` to reuse the existing decision instead of calling the haircut function a second time.
- Preserved the original raw prediction probability, model, calibration policy, sample minimum, maximum haircut, P>65%, EV thresholds, fresh quote checks, bookmaker choice, coupon shape, stake and settlement behavior.
- Server-side authoritative verification remains unchanged.

## Regression test
Added a test with 30 prior results for GOALS / OVER_2.5. It verifies that the ranking decision equals the first effective probability and is strictly greater than the incorrectly double-haircut probability.

## Validation
- Pending Moneyball CI on this branch: all unit tests, TypeScript, build, Cron bundle verification and Wrangler D1 dry-run.
- No changes to `main`, production D1 data, coupon history, bankroll, live quotes, or production deployment.
- No claim of increased hit rate or ROI until future verified settlements support it.
