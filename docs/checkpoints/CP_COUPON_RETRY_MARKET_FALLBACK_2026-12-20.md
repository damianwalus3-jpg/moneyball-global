# MONEYBALL — coupon retry keeps alternate market selections

Date: 2026-12-20 (Europe/Brussels)

## Problem

The daily automatic coupon generator can hold multiple eligible predictions for the same fixture (for example 1X2, Double Chance and Goals). It initially keeps the highest-probability pick per match. When the server rejects that exact prediction because its current quote is missing/stale or its EV is below +3%, the retry path previously added the entire match ID to a rejection set.

That caused every alternative market prediction for the same fixture to be discarded, even when another market could have a fresh confirmed quote and satisfy the same EV gate.

## Change

- Added `isCouponCandidateAvailable` to distinguish prediction-scoped rejections from fixture-scoped rejections.
- Current quote, freshness, expected-value and prediction-level failures reject only the exact prediction ID.
- Server match eligibility failures still reject the complete fixture.
- Already-used fixtures remain excluded across all coupon groups, preserving one use per match.
- Added regression tests for alternate-market fallback and fixture-level exclusions.

## Preserved production gates

- Probability strictly greater than 65%.
- Fresh confirmed prematch provider quote for the exact match, market and selection.
- Expected value at least +3%.
- European senior-men and Brussels-day/future-kickoff eligibility.
- No repeated match across coupons and no reuse in active pending coupons.
- Existing MAIN / MEGA / JACKPOT construction and fixed €5 virtual stake.
- No real-money bets, no stale/synthetic odds, no probability or stake threshold reductions.

## Verification

- Moneyball CI #2687 (run ID `50613988026`) completed with **SUCCESS**.
- Regression/unit tests: PASS; TypeScript: PASS; build: PASS; generated Cloudflare Cron handler check: PASS; Wrangler Worker bindings dry run: PASS.
- PR #332 merged into `main` on 2026-12-20 as commit `4d2881c5ea6bb563e934cd90cd7103b8f6540031`; `main` HEAD was verified at that commit.
- Vercel's status check failed because the free daily deployment quota was exhausted (`api-deployments-free-per-day`). This did not fail the Moneyball CI build.
- Cloudflare reported the PR preview as `Building` in the latest observed status. No deployed preview URL or production rollout was verified at checkpoint time; authenticated live-app E2E remains unverified.
- This change does not alter model probabilities or the deployed Poisson 730-day settings.
- A production improvement in hit rate is not claimed until actual settled results confirm it.


## Post-deployment verification — 2026-12-20

- Main documentation commit `b177572167608cfd4d16473f4ac8bf4e138be5b6` includes the merged PR #332.
- Cloudflare production deploy workflow #1521 (run ID `50614166533`) completed **SUCCESS**. The production deploy job passed:
  - apply additive D1 migrations to all four production databases;
  - full geographic scope tests, Deno Edge type-check, tests, TypeScript and Cloudflare Worker build;
  - deploy to Cloudflare Workers;
  - read-only production SQL smoke tests for the archive backtest;
  - verification of all four production D1 databases and sixteen migrations.
- Moneyball CI #2689 (run ID `50614166641`) completed **SUCCESS**.
- Live public `/api/d1/health` returned `ok=true`, `auth_crypto_ready=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds each reported `ready=true`, 16/16 migrations and no missing tables.
- Live public `/login` returned the Moneyball login page. `/panel` is an authenticated/private view; no signed-in Moneyball browser session was available for automated end-to-end verification.
- Latest health snapshot showed automatic results sync `partial` (95 verified results saved; API-Football fail-closed cooldown-state unavailable and one unmapped ESPN competition); separate Highlightly sync was `blocked` by its 200/440 page budget. These result-provider diagnostics do not undo or invalidate the successful coupon-code deployment. They remain separate operational items; no result or coupon settlement was fabricated.
- Production cutover remains `false` by design. Do not mark the overall migration/cutover complete based only on schema health.
- Outstanding user-account verification: run one scan while signed into the app on the user's Android browser and inspect fresh quote count, generated coupon set, retry outcomes and rejection reasons. Never request the user's password or API key in chat.
