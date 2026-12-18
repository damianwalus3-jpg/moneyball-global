# CP — European archive retry and diagnostics fix

Date: 2026-12-18 (Europe/Brussels)

## Scope
Repair the European league season archive controls after the Matches screen showed a failed 2024 catalogue and an apparently stalled 2025 catalogue. The change improves recovery and diagnosis without changing prediction or coupon behavior.

## Merged implementation
- PR #290: https://github.com/damianwalus3-jpg/moneyball-global/pull/290
- PR-head commit: `6cd6d0d9c768aab51a71991066ebd46d0947d0f2`
- Merge commit: `472e5860ba2b58cb6b48084741ec5fe636cc2584`
- Branch: `fix/european-archive-retry-diagnostics-20261218`

### Changes
1. Added an explicit authenticated owner retry flag (`retry_failed: true`) to the archive start endpoint.
2. An explicit retry can clear the backoff for failed season catalog, fixture-import and standings jobs. Ordinary queue/start requests continue respecting the provider retry window. Jobs already queued/running are not duplicated.
3. Added a pure retry/backoff policy helper and tests covering queued/running jobs, future retry timestamps, expired backoff, explicit override, and invalid/missing timestamps.
4. The archive status route now returns the catalog retry timestamp and up to 30 failed league-season diagnostics, including separate fixture and standings error codes and retry times.
5. The Polish Matches UI now displays safe, user-readable API-Football error descriptions and retry times, plus a mobile-friendly **Ponów błędne importy** button when failed jobs exist.

### Safety
- Does not delete, clear, or rewrite existing European archive rows.
- Does not touch coupon history, coupon legs, predictions, bookmaker odds, settlement state, bankroll transactions or balances.
- No changes to Poisson formula, prediction thresholds, EV gates, odds lock or coupon generation.
- Automatic importer schedule and the maximum of four provider requests per hourly archive run remain unchanged.
- Manual retry only requeues failed jobs; the scheduled importer performs the subsequent provider requests.

## Exact validation
PR-head Moneyball CI run **50298662819** — SUCCESS:
- Vitest: **67 test files, 558 tests passed**.
- TypeScript: PASS.
- Production build: PASS.
- Generated Cloudflare Cron Trigger/scheduled handler verification: PASS.
- Wrangler Cloudflare Worker dry-run: PASS.

Post-merge main CI run **50298855746** — SUCCESS.

Cloudflare production deployment run **50298855819** — SUCCESS.
- Deployed Worker version: `e8070648-4b4b-4516-8a95-aed5d35a01a5`.
- Post-deploy health: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`.
- Production D1 databases `main`, `predictions_a`, `predictions_b`, and `odds`: all **ready**, each **11/11 migrations**, `missing_tables=[]`.
- All four migration commands reported no migrations to apply; no D1 schema migration was introduced by this repair.
- API-Football server key presence was reported as configured; its credential value was not exposed.
- Vercel's separate status reported the free-plan daily deployment limit. Vercel is not the production target; Cloudflare deployment succeeded.

## Remaining live-data verification
- The protected archive status endpoint requires a signed-in Moneyball session. This run did not read private D1 archive rows or issue any API-Football archive-import request.
- On the next signed-in visit to **Mecze**, the page will display the actual stored safe error code and retry time. If failed entries remain, use **Ponów błędne importy** once. That queues them for the next hourly archive cron without placing provider requests at button-click time.
- Do not claim that seasons 2024–2026 are fully imported until the live D1 status shows completed catalogues, league-seasons and fixture/result counts.
- The chronological backtest remains diagnostic-only and cannot establish improvement until it has an adequate paired sample. No model promotion or ROI claim is made.

## Accepted result
The code repair is merged, validated and deployed to the canonical Cloudflare Worker. Live archive population and a new adequate backtest sample remain pending verified D1 status.
