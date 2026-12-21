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

- Source and regression test committed on the feature branch.
- Moneyball CI run #50812672773: SUCCESS. Tests, Deno checks, TypeScript, production build, scheduled-handler check and Wrangler Worker bindings dry-run all passed.
- The Vercel status check reports its free build-rate limit; Vercel is not the production target.
- Pull request #390 remains open and is not merged or deployed to production at this checkpoint. Cloudflare production deploy and live Android scan acceptance remain outstanding.
- No production scan, paid API request, database write, coupon, settlement or bankroll record was changed by preparing this code change.
