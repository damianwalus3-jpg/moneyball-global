# CP — separate GOALS calibration and MEGA package validation (2026-12-20)

Date: 2026-12-20 (Europe/Brussels)

## Source of truth

- Repository: `damianwalus3-jpg/moneyball-global`
- Production base before this benchmark: `8a117f73590a008a26a9352c748ac8f4f670e095`
- PR: #357 — `Benchmark separate GOALS calibration on complete MEGA coupons`
- Branch: `bench/goal-market-calibration-20261220`
- PR-head Moneyball CI #2764 (run `50654575186`): SUCCESS, 30 successful job steps, no failed steps.
- Read-only production archive benchmark #63 (run `50654555130`): SUCCESS, 9 successful job steps, no failed steps.
- Benchmark read the public archive from production D1. No owner coupon ledger, private predictions or user data were used. No database writes or schema migrations were performed.

## Why this test was added

The current temperature calibration was applied only to 1X2 and derived Double Chance. GOALS probabilities (BTTS and Over/Under) remained on the uncalibrated Poisson distribution, even though these markets can enter MAIN/MEGA selections. This branch adds a separate opt-in binary temperature to GOALS and, crucially, scores the resulting full three-leg MEGA packages rather than treating a better single-pick score as proof of better coupons.

## Method

- Keep the live Poisson recency baseline at 730 days and venue shrinkage prior 4.
- Test separate GOALS temperatures: 0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.35, 1.5, 1.75 and 2.0.
- For every target, use only history strictly before the target kickoff.
- At most one highest eligible selection per fixture; eligibility remains strictly P > 65%.
- Mirror current daily package selection: reserve the three highest eligible unique fixtures for MAIN; the next six fixtures become two three-leg MEGA coupons.
- A full package wins only when all three of its legs win. Compare baseline and candidate on the same Brussels dates and fixed chronological 60/20/20 blocks.
- Promotion requires at least 30 paired complete packages in both validation and untouched holdout, positive MEGA hit-rate change on both blocks, and package Brier no worse by more than 0.01. This archive has no historical bookmaker prices, so EV, price freshness and ROI cannot be reconstructed here.

## Actual package results

Live baseline:

| Period | Full MEGA wins | Hit rate | Mean predicted combined probability | Brier | Complete days |
|---|---:|---:|---:|---:|---:|
| Development | 40/90 | 44.4% | 58.9% | 0.2597 | 45 |
| Validation | 8/20 | 40.0% | 52.1% | 0.2372 | 10 |
| Untouched holdout | 19/36 | 52.8% | 52.8% | 0.2485 | 18 |

Key candidate package outcomes (candidate versus the same-period baseline):

| GOALS temperature | Development | Validation | Untouched holdout |
|---:|---:|---:|---:|
| 0.7 | 38/90 (42.2%), -2.2 pp | 13/20 (65.0%), +25.0 pp | 19/36 (52.8%), 0.0 pp |
| 0.8 | 39/90 (43.3%), -1.1 pp | 11/20 (55.0%), +15.0 pp | 19/36 (52.8%), 0.0 pp |
| 0.9 | 34/90 (37.8%), -6.6 pp | 9/20 (45.0%), +5.0 pp | 19/36 (52.8%), 0.0 pp |
| 1.1 | 46/90 (51.1%), +6.7 pp | 8/20 (40.0%), 0.0 pp | 17/36 (47.2%), -5.6 pp |
| 1.2 | 43/90 (47.8%), +3.4 pp | 8/20 (40.0%), 0.0 pp | 15/36 (41.7%), -11.1 pp |
| 1.35 | 45/90 (50.0%), +5.6 pp | 9/20 (45.0%), +5.0 pp | 13/36 (36.1%), -16.7 pp |
| 1.5 | 42/90 (46.7%), +2.3 pp | 7/20 (35.0%), -5.0 pp | 17/36 (47.2%), -5.6 pp |
| 1.75 | 46/90 (51.1%), +6.7 pp | 9/20 (45.0%), +5.0 pp | 17/36 (47.2%), -5.6 pp |
| 2.0 | 44/90 (48.9%), +4.5 pp | 9/20 (45.0%), +5.0 pp | 17/36 (47.2%), -5.6 pp |

T=1.0 is identical to the live baseline in all three periods.

The development-selected candidate is T=1.75 (best development hit rate among the qualifying variants, Brier tie-break). It does not improve package hit rate on the untouched holdout: 17/36 = 47.2% versus 19/36 = 52.8% (-5.6 pp). Validation contains only 20 paired packages, below the required 30; the sample-size gate also fails.

Brier details for T=1.75: development 0.2417 versus 0.2597 (+0.0180 improvement); validation 0.2442 versus 0.2372 (-0.0070, within the -0.01 tolerance); holdout 0.2447 versus 0.2485 (+0.0038 improvement). The hit-rate failure remains decisive.

## Decision

**GOALS calibration promotion gate: NOT PASSED. Keep the existing live Poisson probabilities unchanged.**

The strong T=0.7 validation result does not generalize to development or holdout. T=1.75 looks good on development and has acceptable Brier on holdout, but full MEGA hit rate declines on holdout and validation has too few complete packages. No defensible hit-rate improvement is established.

The new temperature stays opt-in; production scan does not pass it. Live selection gates remain unchanged:
- individual probability strictly >65%;
- EV at least +3%;
- fresh, confirmed pre-match bookmaker quote;
- unique fixtures and exact package structure;
- virtual stake and settlement logic unchanged.

## Next engineering focus

Do not keep tuning GOALS temperature on this same holdout. A more directly actionable follow-up is to test how the six MEGA fixtures are distributed between the two three-leg coupons. The current builder assigns the next six picks contiguously by rank (ranks 4–6, then 7–9), which gives the second MEGA a systematically weaker probability pool. Compare this against an alternating/balanced allocation on a new chronological archive run before considering any production change.
