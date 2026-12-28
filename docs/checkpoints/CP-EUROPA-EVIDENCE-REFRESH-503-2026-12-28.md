# CP-EUROPA-EVIDENCE-REFRESH-503-2026-12-28

## User evidence
- Android screenshot showed the EUROPA automatic coupon generator report failing after a same-day scan.
- Exact user-visible error: `EUROPA_EVIDENCE_REFRESH_FAILED`.
- Endpoint: `/api/d1/coupon-evidence/refresh`.
- The original response hid the inner D1 query stage, so the exact failing statement was not available from the screenshot.

## Root cause and correction
- The completed same-day EUROPA scan already rebuilds and persists today's pending Moneyball predictions using verified D1 history, shared European archive history and stored confirmed prices.
- Immediately afterwards, `runAutomaticCouponGeneration` redundantly invoked `/api/d1/coupon-evidence/refresh`, repeating a heavy history/archive/prediction rebuild before selecting coupons. This work was unnecessary for the immediate post-scan generator.
- The immediate same-day post-scan generation now fetches committed D1 coupon-page data and executes the existing candidate and write gates without repeating that evidence refresh.
- The data fingerprint is checked before optional refresh. Identical 15-minute query refetches therefore stop before the expensive endpoint.
- Successful reports persist their exact source fingerprint in local storage. Reloading the page with unchanged D1 evidence does not repeat the expensive refresh.
- If an older local report for the same scan contains this exact evidence-refresh error, the first retry uses already committed scan output once. Successful generation replaces that failed report and stores a fingerprint. Later genuine data changes can still use the refresh endpoint.
- A tested predicate ensures the optional same-day refresh is used only for EUROPA with a completed scan ID, on today's Brussels date, and not during GLOBAL or G6 bootstrap. JUTRO never uses the same-day refresh endpoint.

## Evidence refresh endpoint hardening
- Serialised owner-verified-history, European archive-history and pending-prediction reads rather than launching all three against the main D1 database concurrently, reducing peak resource-window load.
- Added safe stage diagnostics for session, scan lookup, matches, owner history, archive history, prediction reads, current odds, coupon links, prediction rebuild and per-store writes.
- On caught failures, endpoint now returns `diagnostic_stage` and classified `diagnostic_code`; logs contain redacted diagnostic detail only.
- Evidence batch write failures now return their write-store stage and `D1_BATCH_FAILED`. No ambiguous writes are automatically replayed.

## Release and validation
- PR #730: https://github.com/damianwalus3-jpg/moneyball-global/pull/730 — merged.
- Feature merge commit: 7e0f384bf2ffaa821ec172ede11281afdc5801e8.
- Exact-head branch CI #4298: SUCCESS — 1,584 tests, TypeScript, build, Cron handler validation and Wrangler dry-run all passed.
- Post-merge CI #4299: SUCCESS.
- Cloudflare deploy #1969: SUCCESS.
- Latest main CI #4301: SUCCESS — 1,584 tests across 132 files, TypeScript, production build, Cron Trigger validation and Wrangler dry-run all passed.
- Latest main Cloudflare deploy #1971: SUCCESS.
- Latest main commit after documentation updates: 068449b0a2ce4110798af25a3274ab2ba86318e1.
- Latest production health: ok=true, auth_crypto_ready=true, schema_ready=true; main, predictions_a, predictions_b and odds each ready at 31/31 migrations with no missing tables.

## Preserved safety
- Probability model, history minimum, market calibration, bookmaker selection, odds freshness, EV, coupon composition thresholds and server-side eligibility gates are unchanged.
- No coupon, bankroll, stake, payout or settlement record was rewritten.
- No automatic real-money betting was introduced.
- No D1 writes are retried blindly.

## Remaining Android acceptance
- The new code is live, but this session cannot access the user's authenticated Android session or locally stored API-Football key.
- Reload the app normally; preserve local browser storage and the locally saved API-Football key.
- Run the normal EUROPA scan once, then inspect the generator report. The immediate same-day generation should no longer call the redundant evidence-refresh endpoint.
- If no candidates pass the existing gates, the generator should show the specific rejection reasons and create no coupon. This is a valid result.
- If another evidence refresh is triggered later and fails, the updated message will now include its diagnostic stage and D1 error class.
