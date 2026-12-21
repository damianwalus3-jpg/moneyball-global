# CP — adaptive market calibration at coupon acceptance

Date: 2026-12-21 (Europe/Brussels)

## Problem evidenced by the authenticated Statistics screen

The user's production report showed repeated material overconfidence in selected D1 Poisson predictions:

- Double Chance 1X: mean model P 81.8%, observed hit rate 56.1%, N=57.
- Double Chance X2: mean model P 78.8%, observed hit rate 46.7%, N=30.
- Goals Over 2.5: mean model P 75.2%, observed hit rate 46.9%, N=49.
- Goals Under 2.5: mean model P 75.1%, observed hit rate 45.8%, N=24 (below the 30-observation minimum).
- Goals BTTS NO: mean model P 73.5%, observed hit rate 40.7%, N=27 (below minimum).
- Goals Under 3.5: mean model P 82.2%, observed hit rate 64.8%, N=54.
- Goals Over 1.5: mean model P 90.2%, observed hit rate 96.6%, N=29 (below minimum; no uplift is applied).

This is evidence that raw model P must not be used as the sole coupon acceptance/EV input for every market. These are prediction-level outcomes, not proof of full-coupon hit-rate improvement.

## Change on this branch

Branch: `fix/adaptive-coupon-market-calibration-20261221`

Shared calibration helper and test:
- `src/lib/coupon-market-calibration.ts`
- `server/utils/coupon-market-calibration.test.ts`

Shared D1 loader and authenticated read-only ranking endpoint:
- `server/utils/d1-coupon-market-calibration.ts`
- `server/routes/api/d1/coupon-calibration.get.ts`
- `src/lib/d1-api.ts`

Authoritative integration:
- `server/routes/api/d1/coupons.post.ts`
- `src/routes/_authenticated/mecze.tsx`

The authenticated Matches page now loads the same calibration profiles used by the coupon writer and ranks candidate predictions by effective calibrated P, not only raw Poisson P. Candidates whose effective P is 65% or lower are removed before MAIN/MEGA/TADZIA/JACKPOT assembly. The server independently recomputes the profile and repeats every relevant acceptance check before writing a coupon.

The coupon writer now builds a per-owner reliability profile from the latest 365 days of prior, verified, settled `MONEYBALL D1 POISSON 1.0` forecasts across the main predictions database and both prediction shards. It includes both previously accepted and rejected forecasts so calibration does not depend on whether a quote happened to be available. Repeated scans of the same fixture/market/selection count once, using the latest prior forecast. Pending, unverified, void, paper and future rows are excluded.

For a market/selection with at least 30 prior settled observations:
- Compute the gap between mean model P and observed hit rate.
- Apply a one-sided shrinkage haircut: positive overconfidence gap × N/(N+30), capped at 20 percentage points.
- Never raise P when a market has performed better than its model estimate.
- Below 30 observations, retain raw model P and do not infer a market penalty.

The effective probability is now used by the server for:
- fresh-quote EV validation (+3% standard; +5% TADZIA/JACKPOT);
- the JACKPOT per-leg P>=75% gate;
- saved coupon-leg probabilities and the whole-coupon combined probability.

The immutable prediction row and its original Poisson P are not rewritten. Coupon notes record each applied haircut (market, selection, raw P, effective P, sample size and pp adjustment). If adjusted P falls to 65% or below, the selected prediction is rejected and the client retries another market/fixture candidate; it does not lower any threshold.

## Preserved invariants

- MAIN remains one-leg singles and minimum current odds 1.40.
- MEGA remains three distinct fixtures per coupon.
- JACKPOT remains 3–20 distinct fixtures, AKO 2.80–3.00, effective P>=75% and EV>=+5% per leg.
- Standard coupon gates remain strict P>65%, EV>=+3%, fresh confirmed pre-match odds.
- No changes to €5 virtual stake, bookmaker freshness, immutable price snapshots, settlements, existing coupons, bankroll or historical prediction rows.
- No schema migration and no external paid provider.

## Verification and release state

- Helper unit tests are added, including screenshot-shaped market samples, minimum-sample behavior, no-uplift behavior, duplicate forecast handling and future/unverified/paper exclusions.
- Full branch CI, TypeScript, build, Worker deploy and production D1 verification are still pending.
- No production hit-rate improvement is claimed until forward settled coupon results confirm it.
- Do not merge or deploy this branch before required CI and code review checks pass.
- After deployment, the user must perform one authenticated Android daily scan. The next settled MAIN/MEGA/JACKPOT coupons will show the effective probabilities in the saved legs and calibration adjustment evidence in their notes.
