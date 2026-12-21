# Stage 3 — provider cooldown diagnostics and TheSportsDB 429 circuit

Date: 2026-12-21 (Europe/Brussels)

## Production baseline

- `main` before this repair: `f8a6d7b635153a7743eeab6865fadb50c3bf7a9f`.
- PR #397 was merged and deployed to Worker `ed87a50b-044c-47cf-8b60-67a985c0c080`.
- PR #397's Highlightly seven-day/general and 180-day/active-coupon lookback change passed CI, build, Worker deploy, SQL smoke tests and 4/4 D1 database health checks (17/17 migrations each).
- Production scheduled result sync at `2026-12-21T20:30:46Z` completed `partial` at `20:32:04Z`.
- The new PR #396 diagnostic field finally narrowed the cooldown read fault to `D1_READ_ERROR`; it was not classified as malformed JSON, D1 overload/7429, a missing table/column or a timeout. The old code only returned a generic safe category, so the exact underlying message/structured cause was not available.
- That production run still skipped all four API-Football date requests, saved/reused 109 previously verified results, created zero new dual-source confirmations, settled zero predictions and zero coupons. TheSportsDB returned eight HTTP 429 errors in that one run. Five active coupon legs remained pending at that read.

## Changes prepared on this branch

Branch: `fix/stage3-provider-cooldown-diagnostics-20261221`

1. **D1 cooldown diagnostics**
   - Read nested Cloudflare D1 error fields (`name`, `code`, `errno`, `message`, `cause`, etc.) rather than assuming the thrown value is a flat JavaScript Error.
   - Redact bearer strings, API-key/token/password fields, URLs and long opaque values.
   - Persist only a short safe diagnostic detail alongside the existing diagnostic code in the automatic result-sync summary; never return SQL text, parameters, headers or credentials.
   - Emit the same redacted diagnostic in Worker logs.
   - Keep fail-closed behaviour and the 5-minute unknown-state cooldown. D1 7429 retries remain read-only and bounded.

2. **TheSportsDB HTTP 429 circuit**
   - Stop all additional TheSportsDB calls for the remainder of the current scheduled result-sync run after its first HTTP 429/rate-limit response.
   - Preserve the existing maximum of eight calls when no rate-limit response has occurred.
   - Count skipped calls separately; FootyNomad, ESPN, Highlightly, OpenLigaDB and OpenMatchday continue as independent sources.
   - Do not accept a score from one source and do not increase provider quotas.

## Tests added

- Nested D1 error cause classification and safe detail extraction.
- Redaction of API key / bearer-like values.
- TheSportsDB HTTP 429 detection.
- Query gating: available request budget may be used before a 429; no requests are made after a 429 in the same run.

## Verification still required

- Full PR CI (83 test files, tests, Supabase Edge type-check, TypeScript, build, Cron and Wrangler dry-run).
- Merge/deploy and observe a new production result-sync summary. Its `api_football_cooldown_diagnostic_detail` must identify the underlying reason without disclosing secrets.
- Verify TheSportsDB calls are one or fewer after first HTTP 429, and independent feeds continue.
- The first post-PR #397 Highlightly run must show the new `coupon_pending_matches_loaded` / `coupon_priority_dates_available` counters. PR #397's deploy completed at 20:32:08Z; the 20:30 run began before it was deployed, so that run cannot validate the seven-day/180-day fix.
- Resolve and independently confirm the five active coupon legs; one actual coupon must complete settlement end-to-end before Stage 3 can be called finished.
- Authenticated Android E2E for Coupons, History, Bankroll, Statistics and Tracker remains required.
- Leave `production_cutover=false`; do not fabricate results, mark matches void or write payouts to force completion.
