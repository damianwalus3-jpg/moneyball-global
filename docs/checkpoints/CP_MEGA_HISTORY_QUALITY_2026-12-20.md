# MONEYBALL — MEGA history-quality gate benchmark
Date: 2026-12-20 (Europe/Brussels)

## Objective
Test whether requiring more verified pre-kickoff results per team improves the hit rate of complete two-MEGA packages, without changing the model or lowering live rules.

## Candidate gates
- Current baseline: minimum 4 prior matches per team (current model coverage gate).
- Candidates: minimum 5, 6, 8 and 10 prior matches per team.
- All variants use the exact same live Poisson configuration: 730-day recency half-life, venue shrinkage prior 4, up to 80 chronological matches, and strict target kickoff/country cutoff.
- Each fixture contributes at most one highest-probability selection, strictly P >65%, preserving distinct fixtures in 3 MAIN + 6 MEGA package construction.

## Paired package method
- Baseline and candidate are evaluated on the same Europe/Brussels dates.
- A date contributes only if both baseline and candidate have at least 9 unique eligible fixtures, allowing two complete three-leg MEGA coupons after reserving the three MAIN selections.
- Corresponding MEGA #1 and MEGA #2 packages are paired within the same date.
- Chronological blocks are assigned from the baseline date series: earliest 60% development, middle 20% validation, latest 20% untouched holdout.
- Promotion requires at least 30 paired packages in development, validation and holdout; the candidate must improve hit rate on validation and holdout, with Brier no more than 0.01 worse in either period.

## Scope / safety
- Read-only public production D1 archive benchmark; no owner data, production coupon writes, D1 migrations or bankroll updates.
- No live prediction, coupon selection or history requirement is changed by this experiment.
- Historical archive does not contain time-aligned bookmaker odds, so this is not historical EV/ROI validation.
- Any candidate that passes remains shadow-only until verified fresh bookmaker prices and actual coupon outcomes support it.

## Verified result — 2026-12-20
- CI #2759: SUCCESS.
- Read-only production archive benchmark #61: SUCCESS.
- Source sample: 3,801 eligible single-match picks across 271 Europe/Brussels dates at the current minimum of 4 prior matches per team.
- Baseline package outcomes on paired full-supply dates: development 88/174 = 50.6%, validation 32/52 = 61.5%, untouched holdout 26/40 = 65.0%.
- Minimum 5: development 87/174 = 50.0%; validation 32/52 = 61.5%; holdout 26/40 = 65.0%. No hit-rate uplift.
- Minimum 6: development 86/172 = 50.0%; validation 32/52 = 61.5%; holdout 26/40 = 65.0%. No hit-rate uplift.
- Minimum 8: development 88/166 = 53.0% (+1.2 pp); validation 32/52 = 61.5% (0.0 pp); holdout 26/40 = 65.0% (0.0 pp). The development-only gain did not generalize.
- Minimum 10: development 73/148 = 49.3% (-4.8 pp); validation 32/52 = 61.5%; holdout 26/40 = 65.0%.
- Brier stayed near baseline in all cases; holdout Brier was slightly worse for candidates: 0.2452, 0.2461, 0.2458 and 0.2458 against baseline 0.2443.
- No candidate improved hit rate on both validation and untouched holdout. Promotion gate: **FAILED**.
- Decision: keep the current minimum of 4 prior matches per team. Do not change live scanner or coupon generation based on this experiment.

## Limitations
- Public historic results do not contain matching historic odds, lineups, injury snapshots or confirmed bookmaker prices.
- The package backtest is a model-quality proxy; it does not calculate real historic EV, ROI or stake return.
- A successful CI run and an archive benchmark do not prove future match outcomes or profitability.
