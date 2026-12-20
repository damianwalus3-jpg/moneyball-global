# CP — market-aware MEGA selection benchmark

Date: 2026-12-20 (Europe/Brussels)
Branch: `bench/market-aware-mega-selection-20261220`

## Purpose

Test whether MEGA legs should sometimes use a better-calibrated market (Double Chance or GOALS) instead of simply taking the highest-probability market for every fixture, while preserving the three highest-probability fixtures for MAIN.

This is a read-only historical benchmark and does not change live coupon generation.

## Implementation on this branch

- Each archive forecast now carries the highest qualifying prediction for each of the three coupon markets: 1X2, Double Chance and GOALS.
- For the six MEGA fixtures after reserving the three MAIN selections, a candidate may prefer Double Chance or GOALS only if its same-fixture probability is within a tested margin of the highest same-fixture market probability.
- Sweeps test both market priority orders:
  - Double Chance → GOALS → 1X2
  - GOALS → Double Chance → 1X2
- Margins tested: 0, 1, 2, 3, 5 and 8 percentage points.
- The preferred order and margin are selected only on the earliest 60% development period.
- The selected candidate is evaluated unchanged on the middle 20% validation and final untouched 20% holdout.
- Promotion requires at least 30 paired packages in validation and holdout, positive hit-rate improvement in both, and Brier no worse by more than 0.01.
- The authenticated Matches report and the archive benchmark output will expose the candidate sweep and its validation/holdout decision.

## Safeguards

No changes are made to:
- The production Poisson 730-day model.
- Live threshold P > 65%.
- EV threshold >= +3%, quote freshness, bookmaker priority or odds selection.
- MAIN / MEGA / JACKPOT live package generation.
- No-repeat fixture restrictions, €5 virtual stake, coupon writes, settlement or bankroll.
- Production account history or real-money activity.

Historical archive records contain no reliable bookmaker prices; this benchmark cannot establish historical EV or ROI.

## Regression test

A synthetic test creates a controlled scenario where Double Chance has a slightly lower same-fixture probability but better outcomes. It confirms the candidate is selected on development and evaluated on validation/holdout. This only tests the selection mechanics, not real-world predictive value.

## Remaining checks

- Full Moneyball CI.
- Production archive-only benchmark using D1 public archive rows.
- Review of development / validation / untouched holdout results.
- If the promotion gate does not pass, retain the live selection unchanged.
- Even if it passes, run a separate shadow comparison on fresh bookmaker quotes and actual subsequently settled coupons before any live promotion.
