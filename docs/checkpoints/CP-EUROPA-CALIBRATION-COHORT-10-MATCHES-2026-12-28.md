# CP — EUROPA calibration cohort aligned with 10-match policy

Date: 2026-12-28 (Europe/Brussels)

## Problem

The live coupon reliability profile was built from all verified, settled
MONEYBALL D1 POISSON 1.0 forecasts in the last 365 days. It filtered model
probability above 65%, verified outcomes and source class MODEL, but did not
filter by current team-history sufficiency or model coverage.

After the user raised EUROPA's minimum from 4 to 10 verified prior matches per
team, the calibration sample could still include historical 4–9 match forecasts
and low-coverage forecasts that are no longer eligible for new EUROPA coupons.
This can make the haircut profile describe a different population from the
current coupon candidate pool.

## Change on this branch

- Coupon calibration input rows now include data_coverage.
- A shared guard accepts only forecasts with:
  - home_history_matches >= 10;
  - away_history_matches >= 10;
  - model_coverage >= 55;
  - not marked global_analysis_only and not fixture_scope=global;
  - verified, settled won/lost, source_class MODEL, current probability range
    and 365-day prior window remain as before.
- The query still loads the same owner's records from main, predictions A and
  predictions B. No cross-owner or external records are introduced.
- Old rows without auditable coverage are excluded rather than presumed valid.
- If a market/selection then has fewer than 30 eligible prior outcomes, its
  calibration stays neutral (zero haircut). No prior threshold or minimum
  sample size is reduced.
- GLOBAL Beta remains outside this calibration cohort and keeps its separate
  history rules; global coupon generation remains disabled.

## What this improves / what it does not prove

This aligns the calibration sample with the forecast population that can now
qualify for EUROPA coupons, removing stale short-history and low-coverage
observations from the reliability estimate. It is a cohort-integrity fix, not
a measured hit-rate uplift. The new eligible sample may be smaller and some
markets may no longer meet 30 observations; in those cases no adjustment is
applied until evidence accumulates.

No Poisson formula, probabilities, 10-match history threshold, 55% coverage,
P>65%, fresh confirmed prematch quote, EV>=+3%, bookmaker choice, coupon
assembly or settlement logic is changed.

## Validation

- Unit tests cover exactly 10/10 and 55%, reject 9/10, reject 54.99%,
  exclude GLOBAL, and exclude legacy rows without auditable coverage.
- Calibration examples now use data-coverage evidence matching the live
  EUROPA gate.
- Full CI, TypeScript, build, Cron and Wrangler dry-run pending on PR.
