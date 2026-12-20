# CP — no-vig bookmaker market consensus shadow report

Date: 2026-12-20 (Europe/Brussels)

## Source of truth and release

- Repository: `damianwalus3-jpg/moneyball-global`, production branch `main`.
- PR #361: https://github.com/damianwalus3-jpg/moneyball-global/pull/361
- Merge commit: `cc192d2b5f10a1cf8918380eb787d0b9288d8f4b`.
- PR-head CI run `50663496779`: SUCCESS (tests, TypeScript, build, cron bundle verification and Wrangler dry-run).
- Post-merge main CI run `50663656062`: SUCCESS.
- Cloudflare production deploy run `50663656057`: SUCCESS.
- Production Worker: https://moneyball-global.damianwalus3.workers.dev
- Worker version ID: `89996c3d-4dd2-4223-91db-c9b4eb163933`.
- Post-deploy health: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`. D1 `main`, `predictions_a`, `predictions_b`, and `odds` are each ready with 16/16 migrations and no missing tables.
- No D1 migration was introduced. No coupon, prediction, result, history, bankroll or user finance row was written or rewritten by this feature.
- Vercel free deployment quota remains exhausted but is not the production target; Cloudflare production deploy succeeded.

## Objective

Provide an evidence-based comparison between current accepted Moneyball picks and a no-vig consensus derived from actual fresh bookmaker quotes. The diagnostic is exposed on the authenticated Statistics page as **Moneyball vs konsensus rynku**.

This closes a diagnostic gap: the app already had historical Moneyball calibration and a same-match API-Football Pro comparison, but did not calculate a fair probability from complete current bookmaker outcomes.

## Method

The helper `server/utils/provider-market-consensus.ts`:

1. Considers only actual named-bookmaker quotes from the existing D1 `provider_odds` cache. It rejects odds <=1, unknown bookmaker labels, fair-market/TipsAudit/StrikerAPI feeds, suspended or non-prematch quotes, missing timestamps, future timestamps and any of capture/poll/price timestamps older than six hours.
2. Requires complete mutually-exclusive outcome vectors from the same match, bookmaker and provider. For each outcome set, captured, polled and price timestamps must each be synchronized within 15 minutes.
3. Calculates proportional no-vig probabilities: inverse decimal odds are normalized by their sum. Each bookmaker's complete 1X2 vector is de-vigged independently.
4. Calculates goals probabilities separately for complete BTTS Yes/No, Over/Under 1.5, 2.5 and 3.5 pairs. A stale different goal line does not invalidate a separate synchronized pair.
5. Derives Double Chance fair probabilities from the de-vigged 1X2 vector (1X = P(1)+P(X), X2 = P(X)+P(2), 12 = P(1)+P(2)). It does not incorrectly de-vig overlapping Double Chance selections as if they were mutually exclusive.
6. Requires at least two distinct bookmaker brands for a market-selection consensus. It takes the median fair probability across bookmakers and compares it with the latest accepted pending Moneyball prediction for the same fixture, market and selection.
7. Includes only upcoming fixtures still marked scheduled, with kickoff in the future in the authenticated Statistics query.

The report shows quote rows considered, complete bookmaker market sets, number of model picks reviewed/compared, number without consensus, average Moneyball probability, median no-vig market probability, difference in probability points, and counts where Moneyball is above/below market.

## Safety and unchanged production policy

- Shadow/measurement only. The comparison is not fed into MAIN, MEGA, JACKPOT or TADZIA selection.
- Live Poisson model, P >65% gate, EV >=+3% gate, fresh confirmed prematch quote rules, first confirmed odds lock, unique-fixture restrictions and €5 virtual stake are unchanged.
- It does not change model probabilities, create or reject picks, save coupons, make real-money bets, or alter bankroll/settlement.
- A positive Moneyball-minus-market probability gap is only a model disagreement signal. It is not proof of positive EV or profitability.
- The report reads the existing odds cache; it makes no additional API-Football requests.

## Tests

Added `server/utils/provider-market-consensus.test.ts` with six tests covering:
- no-vig 1X2 normalization and Double Chance derivation;
- separate GOALS pairs;
- incomplete or single-bookmaker sets;
- stale, suspended and fair-odds-only quote rejection;
- mixed quote timestamps;
- latest-prediction deduplication and exclusion of rejected, settled, invalid and <=65% picks.

Full Moneyball CI, TypeScript, production build, generated Cron verification and Wrangler dry-run passed on PR head and main. Cloudflare deployed production successfully and checked all four D1 databases.

## Limitations and next evidence

- The Statistics comparison is a current shadow snapshot calculated from the existing D1 odds cache when the authenticated Statistics endpoint is requested. This feature does not create a separate immutable historical market-probability ledger.
- An authenticated Android Statistics screen check has not yet been performed in the user's session; therefore the number of comparable fixtures/bookmakers visible to the owner is not yet confirmed.
- This is not a chronological market-vs-Moneyball backtest and it does not prove a hit-rate, ROI or Brier improvement.
- Next evidence gate: inspect the authenticated Statistics report on a day with upcoming fixtures and at least two bookmakers; then, before using market disagreement in MEGA selection, implement and validate a durable pre-kickoff shadow-snapshot/settlement comparison on future fixtures. Require adequate samples and a chronological validation/untouched holdout before changing live MEGA ranking.

## MEGA decision

Do not replace the live contiguous MEGA 3+3 allocation or loosen any selection thresholds on the basis of this diagnostic. Prior archived tests of higher probability thresholds, hard/soft league diversification, history-depth gates and balanced/rank-partition allocation failed at least one predeclared validation/holdout promotion criterion. This release adds the missing market measurement; it is not a proven accuracy improvement.
