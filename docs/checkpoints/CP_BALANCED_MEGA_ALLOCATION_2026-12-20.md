# MONEYBALL — balanced MEGA rank-allocation benchmark
Date: 2026-12-20 (Europe/Brussels)

## Objective
Test the exact follow-up identified by CP_GOALS_CALIBRATION_MEGA_2026-12-20: whether distributing the six MEGA candidates across two three-leg coupons improves the complete-package hit rate versus the current contiguous rank split.

## Variants
- Baseline: after reserving the three highest-probability unique fixtures for MAIN, MEGA #1 receives ranks 4–6 and MEGA #2 receives ranks 7–9.
- Candidate: preserve the same MAIN reservations and same six MEGA fixtures, but alternate ranks: MEGA #1 receives 4/6/8 and MEGA #2 receives 5/7/9.
- This isolates package allocation only. It does not change model probabilities, fixture eligibility, selection threshold, candidate pool, bookmaker prices, EV, coupon counts, or stake.

## Evaluation
- Read-only historical archive.
- Identical Brussels dates and identical fixtures in baseline/candidate.
- Chronological 60% development / 20% validation / 20% untouched holdout.
- Score a coupon as won only when all three legs win.
- Compare hit rate and package Brier score.
- Promotion requires at least 30 paired packages in both validation and untouched holdout, a positive hit-rate change in both, and Brier no worse by more than 0.01 in either block.
- No historical bookmaker prices are available in the archive; this cannot establish historical EV, quote freshness or ROI.

## Safety
- Benchmark-only. No production generator or Poisson model changes.
- Existing live rules remain P >65%, EV >= +3%, fresh confirmed pre-match odds, €5 virtual stake, no repeated fixtures, 3 MAIN, 2 MEGA of 3 legs and 1 exact-three-leg JACKPOT.
- Do not promote the candidate based on development or pooled results alone.

## Status
- Implementation and synthetic regression test committed on branch `bench/balanced-mega-rank-allocation-20261220`.
- Results are reported separately for development, validation and untouched holdout; the promotion gate also requires at least 30 packages in development, validation and holdout.
- Pull request: #359 — https://github.com/damianwalus3-jpg/moneyball-global/pull/359 (open, not merged).
- GitHub Actions workflow runs for the PR head were not returned; combined commit status currently exposes only the Vercel free-deployment-quota failure. Vercel is not the production target.
- No read-only production archive run has yet been executed for this new variant; therefore there are no historical performance results yet.
- No production coupon behavior has changed.
