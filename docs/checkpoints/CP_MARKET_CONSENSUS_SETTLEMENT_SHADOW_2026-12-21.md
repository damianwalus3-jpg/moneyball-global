# MONEYBALL — immutable market-consensus snapshots and settled comparison

Date: 2026-12-21 (Europe/Brussels)

## Production release

- PR #379: https://github.com/damianwalus3-jpg/moneyball-global/pull/379
- Merge commit: `7ecee87a3f4fc79acc5cfade8c5711aaf740732a`.
- PR-head CI: SUCCESS (run `50753596785`).
- Post-merge main CI: SUCCESS (run `50753772070`).
- Cloudflare production deploy: SUCCESS (run `50753772007`).
- Worker version: `80f1797d-b15c-4baa-a7ab-3938fc99fe65`.
- All four production D1 databases passed verification with 17/17 migrations each.
- No migration was needed. No backfill or rewrite of existing predictions, coupons, settlements, results, bankroll or finance records was performed.

## Why this was added

The existing Statistics page compared current Moneyball picks with bookmaker consensus, but that was a live shadow view, not a durable pre-kickoff snapshot. Once odds changed, we could not later compare the exact market estimate that existed when Moneyball produced its pick.

This release records a no-vig market probability with each newly created D1 Poisson prediction when a valid complete market consensus is available. The snapshot is stored within prediction `data_coverage` and is labelled:

- `market_consensus_snapshot`
- `market_consensus_usage = SHADOW_ONLY_NOT_USED_FOR_DECISION`

## Snapshot rules

- Only actual named bookmaker prices already fetched by the scan are used; no additional provider calls are made.
- A complete mutually-exclusive outcome set is required for each bookmaker.
- Every accepted price must be fresh, prematch, unsuspended and have valid capture, provider-poll and price timestamps.
- Each bookmaker's outcome prices are normalized separately using proportional no-vig probabilities.
- At least two distinct bookmaker brands are required for a consensus.
- Double Chance is derived from the no-vig 1X2 vector; it is not incorrectly normalized as an independent mutually-exclusive market.
- GOALS lines (BTTS and each Over/Under line) are evaluated as their own pairs.
- Snapshot capture time and method are stored with the probability and bookmaker count.

## Settled comparison

Statistics now adds a read-only comparison for the exact saved snapshot and the eventual verified result. It reports separately by market and selection:
- sample size and observed hit rate;
- mean Moneyball probability and mean pre-kickoff market probability;
- Moneyball Brier score and market Brier score;
- Brier improvement of Moneyball relative to market.

Only approved, verified, settled predictions are included. A snapshot must have at least two bookmakers, the expected no-vig method, and a capture time no later than prediction creation. Duplicate match/market/selection forecasts are reduced to the latest prediction. Samples below 30 are marked as small.

## Important interpretation

This is a measurement improvement, not a demonstrated prediction or coupon hit-rate improvement. The new comparison will initially be empty or small because earlier predictions do not contain snapshots and are intentionally not backfilled. The sample grows only as newly scanned predictions obtain a valid two-bookmaker consensus and their matches later settle with verified results.

No probability calibration, bookmaker selection or coupon ranking is changed by this PR. No shadow market probability is blended into live Moneyball picks.

## Production coupon rules remain unchanged

- MAIN: one event per coupon, minimum fresh combined price 1.40 per saved single.
- MEGA: three unique events per coupon.
- JACKPOT: 3–20 unique events; combined AKO 2.80–3.00; each leg P >=75%, fresh confirmed prematch odds and EV >=+5%.
- Standard model gate remains strictly P >65%, fresh confirmed prematch odds and EV >=+3%.
- €5 virtual stake; no real bets are placed.
- No repeated fixtures across the same-day generated package or active pending coupons.

## Remaining acceptance test on Android

The screenshot incident showed odds pagination at 6/9. PR #378 fixed the flow so coupon generation waits for complete odds pagination and explicitly requested team history, and missing-quote forecasts are deferred rather than prematurely rejected during partial odds scans.

After opening/reloading the authenticated Android `/mecze` page, continue the saved odds cursor until the final page. Preserve browser data and the device-local API-Football key. Then inspect the completed scan report:
- odds pages fetched / total and `api_football_odds_complete`;
- `fixture_coverage.analyzed`, `with_model_picks`, `without_verified_history`, `with_fresh_quotes`;
- `model_markets_with_quotes / model_markets_evaluated`;
- matched fixtures and mapped fresh quotes in API-Football diagnostics;
- automatic package results and the number of unique eligible fixtures.

Do not claim a hit-rate improvement until actual future coupons have been generated, settled and evaluated against adequate forward samples. No probability/EV thresholds should be loosened merely to increase the number of coupons.
