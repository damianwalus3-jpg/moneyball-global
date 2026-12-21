# MONEYBALL — full single-pass daily match analysis

Date: 2026-12-21 (Europe/Brussels)

## Problem

The authenticated Android Matches page exposed a continuation action after five odds pages. The browser scan explicitly capped each invocation at five pages even though the same API client already supports a 100-page hard ceiling and persists a cursor. As a result, a normal daily scan could be split across multiple manual runs. Coupon generation correctly waited for the odds pagination and history-completion gates, so the user experienced a partial scan followed by a separate continuation step.

## Change prepared

Branch: `fix/full-match-scan-single-pass-20261221`

- Changed the odds page budget per scan from five to the existing hard maximum of 100 pages.
- The scanner still respects the smaller of the confirmed API-Football daily quota, per-minute quota and the 100-page ceiling. It does not infer quota or exceed the provider's confirmed remaining request allowance.
- Pages are still fetched sequentially with the existing 220 ms pacing. A full pagination clears the local cursor only after the final page.
- A provider error, exhausted quota or interrupted request still leaves the last successful page cursor available for safe continuation; it is not misreported as a complete scan.
- Fixture-specific odds fallbacks remain capped and run only after the primary date pagination completes.
- No changes were made to Poisson probabilities, model thresholds, EV, odds freshness, bookmaker locking, calibration, coupon structure, stake, bankroll or historical records.

## Analysis completeness review

The production Worker already iterates through the full set of canonical matches for the scan and calls the Poisson engine for each match using merged verified history and European archive history. Missing or insufficient history remains visible and blocks an unsupported pick. Missing or stale odds are not fabricated; provisional price-only rejections can be reconsidered by the coupon writer using independently verified fresh prices. The daily coupon writer is gated on complete odds pagination and history status.

This change removes the artificial five-page boundary for ordinary scans; it does not promise that API-Football will return odds for every match or that every league has complete historical data.

## Regression test

Updated `src/lib/api-football-browser.test.ts` so a seven-page provider response must be downloaded in one browser scan, in page order, with `api_football_odds_complete=true` and the local cursor cleared. Existing tests continue to cover quota-limited partial pagination, cursor persistence, resume and cursor reconciliation.

## Release status

- PR #390 merged to main as commit 31cfc64d763c873b7370f3a5482174749f6c1328.
- PR CI #50812672773 and post-merge main CI #50813024725: SUCCESS. Full suite: 742 tests across 78 files; Deno checks, TypeScript, build, scheduled-handler validation and Wrangler dry-run passed.
- Cloudflare deploy #50813024712: SUCCESS. Live Worker version d49f590f-acbd-45e0-99cf-163eeb6ef8e7 at https://moneyball-global.damianwalus3.workers.dev.
- Production health: ok=true, schema_ready=true, auth_crypto_ready=true, API-Football key configured; all four D1 databases ready at 17/17 migrations with no missing tables; no new migrations needed.
- production_cutover=false remains unchanged. This release does not claim that Supabase is decommissioned or that Android authenticated end-to-end acceptance has passed.
- Required next operational verification: one authenticated Android /mecze scan after deployment, preserving the local API key and any saved cursor. Verify all odds pages, complete history, fresh quote availability and resulting coupons. No user scan or additional paid API request was triggered by this release.
- The Vercel free-build-rate status is unrelated; Vercel is not the production hosting target.
- No existing coupon, settlement, bankroll or historical record was changed. No hit-rate improvement is claimed until future coupons settle and are evaluated.
