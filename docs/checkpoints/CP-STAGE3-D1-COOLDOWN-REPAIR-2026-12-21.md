# Stage 3 — D1 cooldown and coupon-result priority repair

Date: 2026-12-21 (Europe/Brussels)

## Baseline

- Production branch: `main`
- Baseline SHA: `11159f4057c6aef9e9ac44bfe9d6773a12391614`
- Working branch: `fix/stage3-d1-cooldown-diagnostics-20261221`
- Scope: repair the shared API-Football cooldown read safely and give active-coupon fixtures priority within the existing bounded alternate-source lookup budget.
- No production D1 data, coupons, prediction outcomes or bankroll entries were changed.

## Evidence and diagnosis

The latest production result-sync record (20:00 UTC) completed with status `partial`. It reused 102 previously verified dual-source results, saved one new dual-source confirmation, and settled zero predictions and zero coupons. The run failed closed for API-Football because the cooldown read returned `COOLDOWN_STATE_UNAVAILABLE`.

The old cooldown query invoked SQLite `json_extract(summary, ...)` directly on a TEXT column. Cloudflare D1 documents that JSON functions throw a `malformed JSON` SQL error when the input is not valid JSON:
- https://developers.cloudflare.com/d1/sql-api/query-json/

The database also documents D1 error 7429 (overloaded) and recommends retrying idempotent operations with exponential backoff and jitter:
- https://developers.cloudflare.com/d1/observability/debug-d1/

The underlying production exception was not exposed by the old catch block. Therefore malformed historical JSON is a concrete, code-supported failure mode and was hardened, but it is not yet asserted as the confirmed production root cause until the next live run reports a diagnostic / succeeds.

## Changes prepared

1. All cooldown JSON reads now pass a `CASE WHEN json_valid(summary) THEN summary ELSE '{}'` guard before `json_extract`. Malformed legacy summary text can no longer abort the whole shared-cooldown query. A malformed, recent result-sync summary is separately treated as an invalid active cooldown for the normal 30-minute window, so the guard never turns an unknown rate-limit state into permission to call the provider.
2. The read-only cooldown query retries D1 overload errors (7429 / overloaded) up to two times after the initial attempt, with bounded exponential backoff and jitter. Other errors are not retried.
3. On continued failure, the app still fails closed for five minutes. It now stores a non-sensitive diagnostic class in the result-sync summary: malformed JSON, overload, SQL/schema, transient or generic read error. Raw SQL errors, row contents, tokens and provider keys are not exposed.
4. TheSportsDB's existing maximum of eight queries per scheduled run remains unchanged. Within selected dates, fixtures linked to active coupons are now checked before background fixtures, with deterministic kickoff/id ordering. The existing independent-source agreement and exact-match checks remain unchanged.

## Validation

- Local SQLite reproduction: query executed successfully with a deliberately malformed historical `summary` row; a recent malformed result-sync summary also produces `COOLDOWN_STATE_INVALID` and remains fail-closed when no valid cooldown row exists.
- Added tests for guarded JSON SQL, error classification, bounded D1 overload retries and active coupon fixture ordering.
- GitHub CI / TypeScript / production build / Cloudflare deployment: pending PR validation.

## Safety and remaining completion gates

- No cooldown fail-open behavior.
- No increase to TheSportsDB query budget and no new provider or paid service.
- No one-source result acceptance, score guessing, forced voiding or manually fabricated coupon payout.
- After CI passes and the PR is merged, production must show a new scheduled run. The next `automatic_results_sync.summary.api_football_cooldown_diagnostic` should be inspected, with API-Football requests either legitimately skipped by an active provider cooldown or successfully resumed.
- At least one real coupon-linked final result must be independently confirmed and traced through `match_results`, predictions, `coupon_legs`, coupon status, one correct ledger transaction and the resulting bankroll balance.
- Authenticated Android verification of Coupons, History, Bankroll, Statistics and Tracker remains required. These device checks cannot be truthfully claimed without the user's signed-in Android session.
- Do not mark Stage 3 100% complete or set `production_cutover=true` before all end-to-end and rollback gates pass.
