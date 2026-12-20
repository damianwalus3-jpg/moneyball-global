# CP — soft MEGA diversification benchmark (2026-12-20)

Date: 2026-12-20 (Europe/Brussels)

## Source of truth and deployment

- Repository: `damianwalus3-jpg/moneyball-global`
- Production branch: `main`
- PR #347 merged as `a79cdceb38f88e4962b26e5b0fbdd820fc503b69`.
- Moneyball CI #2734 on the PR head: SUCCESS (tests, TypeScript, build, cron verification and Wrangler dry-run).
- Read-only production archive benchmark #50 (run `50630203192`): SUCCESS.
- Post-merge Moneyball CI #2735: SUCCESS.
- Cloudflare Deploy #1534 (run `50630540469`): SUCCESS.
- Worker: `https://moneyball-global.damianwalus3.workers.dev`
- Deployed Worker version: `2ba45a9f-2291-4c92-9a1d-a05dbf1bcecd`.
- All four production D1 databases passed verification with 16/16 migrations each. No schema migration was required.

## Why this checkpoint exists

The Android report showed only 200 targets / 199 paired fixtures. The MEGA package section had only six paired packages per chronological block, below the required 30. A larger read-only benchmark against production D1 is therefore used for package research.

The full archive sample had:
- 11,259 archived fixtures/results.
- 3,935 chronological targets split into development 2,361, validation 787 and untouched holdout 787.
- 271 Brussels dates with eligible predictions.
- 134 dates with at least nine unique qualifying fixtures (three MAIN reservations plus six MEGA legs).

The benchmark uses only public archive match results strictly before each target kickoff. Historical bookmaker prices are not available in the archive.

## Earlier hard league-diversification comparison

At the live threshold P > 65%, package-level outcomes were:

| Period | Baseline | Different leagues | Result |
|---|---:|---:|---|
| Development | 88/176 = 50.0% | 88/176 = 50.0% | No hit-rate gain; Brier worsened from 0.2542 to 0.2570 |
| Validation | 32/52 = 61.5% | 32/52 = 61.5% | No hit-rate gain; Brier improved from 0.2343 to 0.2281 |
| Holdout | 26/40 = 65.0% | 29/40 = 72.5% | +7.5 pp; Brier improved from 0.2443 to 0.2284 |

The hard-diversification promotion gate did not pass because development and validation did not show a higher hit rate. The holdout increase alone is insufficient.

## New soft-diversification sweep

PR #347 added five candidate limits for the maximum probability loss when preferring a different league: 1, 2, 3, 5 and 8 percentage points. The top three unique fixtures are reserved for MAIN first. The margin is chosen only on development; the chosen candidate is then evaluated unchanged on validation and untouched holdout.

### Development candidate sweep

Baseline: 88/176 = 50.0%, Brier 0.2542.

| Maximum P loss | Candidate | Hit-rate change | Candidate Brier |
|---:|---:|---:|---:|
| 1 pp | 89/176 = 50.6% | +0.6 pp | 0.2523 |
| 2 pp | 88/176 = 50.0% | 0.0 pp | 0.2555 |
| 3 pp | 89/176 = 50.6% | +0.6 pp | 0.2556 |
| 5 pp | 88/176 = 50.0% | 0.0 pp | 0.2572 |
| 8 pp | 88/176 = 50.0% | 0.0 pp | 0.2570 |

The development-only rule selected **1 pp**: it tied the best development hit rate and had the lower Brier score of the tied candidates.

### Independent validation and holdout for selected 1 pp

| Period | Baseline | Soft candidate | Hit-rate change | Brier baseline → candidate |
|---|---:|---:|---:|---:|
| Validation | 32/52 = 61.5% | 32/52 = 61.5% | 0.0 pp | 0.2343 → 0.2343 |
| Untouched holdout | 26/40 = 65.0% | 27/40 = 67.5% | +2.5 pp | 0.2443 → 0.2381 |

**Promotion gate: NOT PASSED.** The selected candidate did not improve hit rate on validation. The positive holdout difference is promising but does not authorize a live generator change.

## Other observed model findings

- The chronological recency promotion gate continues to retain the production Poisson 730-day baseline. The 365-day candidate's slight full-sample improvement did not pass validation and holdout together.
- Dixon–Coles candidates did not establish a consistent gain over the live baseline.
- The previous archive model-enhancement report found zero eligible paired xG targets; xG cannot be promoted on that sample.
- The user-account history in the Android 200-target report was eligible for 0/200 forecasts; that report used the clearly labelled synthetic public-history control. It was not the user's own historical prediction history.

## Production decision

**Do not change live MAIN / MEGA / JACKPOT generation based on these results.**

PR #347 adds:
- The soft-diversification benchmark and chronological promotion gate.
- Regression tests, including a synthetic scenario proving that the selection procedure works.
- A soft-diversification section in the authenticated Matches archive report.
- Full archive workflow output for the read-only benchmark.

It does **not** change:
- Live Poisson probabilities or the 730-day recency setting.
- Probability threshold P > 65%.
- EV threshold >= +3%.
- Fresh confirmed pre-match bookmaker quote and odds freshness checks.
- Frozen first confirmed quote and retry behavior.
- MAIN / MEGA / JACKPOT construction, no-repeat rules or €5 virtual stake.
- Result settlement, coupon records, bankroll or real-money behavior.

## Remaining acceptance gate

The public archive has no trustworthy historical bookmaker prices, so these results cannot reconstruct historic EV, odds freshness, exact live coupon composition, profitability or ROI.

Before any soft-diversification strategy is promoted into the live generator:
1. Run a read-only/shadow comparison against fresh confirmed provider quotes on the actual daily scan.
2. Keep the existing EV >= +3% and P > 65% gates unchanged.
3. Compare selected packages and actual settled outcomes on further chronological samples.
4. Require improvement on validation and untouched holdout, with Brier no worse than 0.01.
5. Verify the authenticated Android coupon save and settlement flow.

Until these conditions pass, retain the current production coupon generator.
