# CP — Coupon-qualified model enhancement benchmark
Date: 2026-12-19 (Europe/Brussels)

## Objective
Improve Moneyball coupon pick quality by testing refinements on top of the currently deployed Poisson model with a 730-day recency half-life. The benchmark must assess the actual coupon-eligible pool (strict probability >65%), not only 1X2 classification accuracy.

## Candidate variants
- Current production baseline: Poisson, 80-match maximum history, 730-day half-life, venue shrinkage prior 4.
- Dixon–Coles low-score dependence, rho -0.03 / -0.06 / -0.09 / -0.12, added to the 730-day baseline.
- 1X2 probability temperature calibration, T 0.7 / 0.8 / 0.9 / 1.0 / 1.1 / 1.2 / 1.35 / 1.5 / 1.75 / 2.0, added to the 730-day baseline.
- Chronological same-league Elo blend, 10% / 20% / 30%, added to the 730-day baseline and only when both teams have at least three prior same-league results.

## Evaluation and promotion gate
- Maximum one highest-probability eligible selection per fixture; strict P >65%, with separate market statistics available for 1X2, Double Chance and goals.
- Every candidate is paired with the current 730-day baseline on precisely the same historical target fixtures.
- Chronological split: earliest 60% development, middle 20% validation, latest 20% untouched holdout.
- Select a candidate on development only: at least 30 eligible picks, then highest hit rate, Brier tie-break, coverage as final tie-break.
- Live promotion requires at least 30 candidate and baseline eligible picks on both validation and untouched holdout; higher hit rate on both; Brier no more than 0.01 worse on either.
- If no candidate passes, retain the deployed model. No coupon thresholds, bookmaker price freshness rules, EV >= +3%, stake or coupon construction rules are weakened.

## Data limits
The public historical archive has completed scores but no reliable historical bookmaker odds. This test measures quality/calibration of probability-qualified picks; it cannot reconstruct the historical EV filter, exact coupons, odds freshness, ROI or profit.

## Scope / safety
This branch changes benchmark logic, tests, report types and the Matches-page benchmark display only. It does not change the live prediction scan or production database records. Any future live model change requires the above gate and a separate verified PR/deployment.

## Status
- Implementation added to the archive-only backtest evaluator.
- Automated benchmark and full CI are pending on this branch.


## Verified archive benchmark result
- Benchmark run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50535235823 — SUCCESS.
- Full Moneyball CI run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50535247199 — SUCCESS (tests, TypeScript, build, cron verification and Wrangler dry-run).
- D1 production archive: 11,259 fixtures/results; 1,472 chronological targets.
- Split: development 883; validation 294; untouched holdout 295 targets (eligible forecast samples can differ slightly by model).
- The development-selected candidate was Poisson 730d + Dixon–Coles rho -0.03:
  - Development: 707/883 = 80.1%, versus paired live baseline 79.8%.
  - Validation: 265/294 = 90.1%, equal to baseline 90.1%.
  - Untouched holdout: 240/289 = 83.0%, versus paired baseline 241/289 = 83.4%.
  - Promotion gate: NOT PASSED — no strict validation and holdout hit-rate improvement.
- Probability temperature candidates did not beat the live baseline in development/validation under the predeclared selection rule. Some temperatures improved the holdout but not validation, so they are not promoted.
- Elo candidates did not produce consistent improvements across all three time blocks; none passed the predeclared gate.
- No candidate was promoted to the live scanner. Existing Poisson 730d remains production.
- The PR adds the coupon-focused benchmark output to the model evaluation and the Matches-page archive diagnostic panel only; it does not change coupon rules or live prediction logic.
