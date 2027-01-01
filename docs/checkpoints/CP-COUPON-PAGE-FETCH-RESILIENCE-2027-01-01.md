# CP — Coupon page fetch resilience and D1 query pressure — 2027-01-01

## User evidence

Two Android screenshots at approximately 18:46 Europe/Brussels show:
- Generator attempt associated with completed scan `85a1d010-0060-489b-9115-0ad122f0d807`.
- Failure text: `Nie udało się połączyć z serwerem MONEYBALL D1 (/api/d1/coupon-page-data; TypeError: Failed to fetch)`.
- All candidate counts, fixture counts, persisted coupons and persisted legs remain zero.
- EUROPA market-movement audit is unavailable, and no market comparison candidates appear.

## What the UI error proves (and what it does not)

- The displayed `TypeError: Failed to fetch` is thrown by the browser's `fetch()` before an HTTP response is received. It is not a model rejection, odds rejection, EV rejection or proof that D1 returned a structured 503.
- If the Worker route catches a D1 SQL overload, it returns JSON `COUPON_PAGE_QUERY_FAILED` with `diagnostic_stage` and `diagnostic_code`; the browser client already maps that response to a stage-specific message.
- Therefore the screenshot proves the browser did not receive an HTTP response from `/api/d1/coupon-page-data`. It does not by itself identify whether the cause was a transient network failure, Worker termination, or a request that failed before a response could be completed.
- The coupon generator loads this endpoint before it can read or rank any prediction; a transport failure correctly leaves all downstream counters at zero and prevents writes.

## Root-cause review of the request path

- The endpoint read five datasets from the same operational D1 database concurrently immediately after the scan.
- One query performed a full owner-scoped `GROUP BY coupon_id` over `bankroll_transactions`, even though the UI only needs aggregates for coupons already returned to the page.
- Other reads on the operational D1 database were already serialized for linked and current predictions, but the first five reads and historical matches/results still created bursts.
- The browser D1 client failed a GET immediately on a network-level TypeError and had no bounded read retry. POST writes correctly require a different policy and must not be replayed automatically.
- Prior incident CP-COUPON-PAGE-MAIN-PREDICTIONS-503-2026-12-28 had already reduced the current-match prediction query from a two-step ID lookup to the owner/match composite index; this repair preserves that optimization and adds no new prediction filters.

## Changes in this branch

1. **Browser transport resilience**
   - `d1Request` now retries transient `TypeError` network failures for GET/HEAD at most twice, with 250 ms and 750 ms delays.
   - Read-only HTTP 502/503/504 responses are also retried at most twice.
   - POST/other writes are never automatically retried, because the server may have committed the write before a connection failure.
   - Regression tests cover recovered network failure, recovered 503, exhausted network failure, and no POST replay.

2. **Lower D1 request pressure**
   - `/api/d1/coupon-page-data` now serializes the first operational D1 reads instead of issuing five simultaneous requests against the same database.
   - The ledger aggregate is now restricted to the exact coupon IDs loaded for this page; it no longer groups over every coupon transaction for the owner.
   - Large coupon lists are chunked within D1's 100-parameter bind limit.
   - Main D1 read stages use `withD1PreflightReadRetry` for the documented overload/7429 response. Existing owner filters and all prediction/match/coupon eligibility behavior remain intact.
   - Current match predictions remain a direct `owner_id + match_id` read; prediction shards remain independent reads.

3. **Targeted index**
   - Additive migration `0037_coupon_page_ledger_lookup.sql` adds partial index `bankroll_owner_coupon_type_idx(owner_id,coupon_id,transaction_type)` for owner/coupon ledger reads.
   - Added migration 0037 to the health endpoint's required migration manifest so production health cannot report all migrations ready while the new index is absent.

## Guardrails preserved

- No changes to candidate history, calibrated probability, odds provenance, EV thresholds, market selection, coupon composition, stake, payout or settlement.
- No changes to GLOBAL strategy or generation policy.
- No made-up odds or synthetic coupon legs.
- No automatic replay of any financial write.
- No destructive data migration or data rewrite.

## CI, deploy and acceptance

- Branch CI must pass unit tests, TypeScript, app build, Worker build, Cron validation and Wrangler dry-run.
- Production migration 0037 must be applied and the Worker deployed successfully before calling this patch live.
- After deployment, user should refresh the same authenticated Worker-origin app and open Mecze/Kupony without clearing local storage or deleting the API-Football key.
- Production acceptance is complete only after `/api/d1/coupon-page-data` returns successfully in the authenticated session, the generator diagnostics report actual candidate counts, and at least one coupon's returned ID plus exact legs are read back from D1.
- The current screenshot contains no confirmed coupon. Do not claim that a coupon exists until the read-back succeeds.
- Do not adjust the overall project completion percentage solely from this reliability patch.

## Merge status — 2027-01-01

- PR #894 merged to `main`: https://github.com/damianwalus3-jpg/moneyball-global/pull/894.
- Squash commit: `12899c07d05233067e77780f3d7e8537aa076a21`.
- Exact-head PR CI passed: 156/156 test files, 1,846/1,846 tests; Supabase Edge Function type-check, app TypeScript, app build, Cron validation and Wrangler dry-run all passed.
- The independent Vercel preview check still reports its free-tier build-rate limit. It does not replace the Cloudflare production deploy.
- Cloudflare deployment and production migration 0037 still require post-merge confirmation. Authenticated Android coupon-page read-back remains pending.

## Final production release — 2027-01-01

- PR #894 is merged into `main` via `12899c07d05233067e77780f3d7e8537aa076a21`.
- The deployment workflow initially published the Worker and applied migration 0037 successfully. Its final readiness parser still expected 36 migrations and therefore rejected the health payload, even though the production response showed all four D1 databases ready at 37/37 with no missing tables.
- Fixed the deploy workflow's hard-coded health expectation from 36/36 to 37/37 in commit `75f7c4dd3d4595d8c42980108233695fdbdb9ed5`.
- Latest main CI run #4930 / ID `53178494745`: SUCCESS — 157/157 test files, 1,850/1,850 tests, Edge Function type-check, app TypeScript, app build, Cron validation and Wrangler dry-run all passed.
- Latest Cloudflare deployment run #2153 / ID `53178494707`: SUCCESS.
- Published Worker version: `8e78c17c-45d2-4532-bba2-38adbf6ea44b`.
- Production D1 health payload observed during the first post-migration deployment: `schema_ready=true`; main, predictions_a, predictions_b and odds each `ready=true`, `migrations_applied=37`, `migrations_required=37`, `missing_tables=[]`.
- The final code-only deployment skipped repeating the D1 migration and health-gate steps by design; the 37/37 health payload above was returned by the immediately preceding deployment after migration 0037 was applied successfully. The follow-up deployment only corrected the hard-coded workflow expectation and republished the already-tested application.
- Authenticated Android coupon-page acceptance remains outstanding. This session cannot see the user's private Moneyball browser session. A coupon is not claimed until the user-specific `/api/d1/coupon-page-data` GET succeeds, generator counts appear, and a saved coupon ID plus exact legs are read back.

## Follow-up after Android screenshot at 19:16 — stale client bundle suspected

- The user retried the EUROPA generator at 19:15 using the same scan ID `85a1d010-0060-489b-9115-0ad122f0d807`; the screen again displayed `TypeError: Failed to fetch` from `/api/d1/coupon-page-data` and all counts remained zero.
- The displayed message still has the pre-fix wording and does not include the new `próby: 3` suffix implemented in `src/lib/d1-api.ts`. This is evidence that the Android client may still be executing an older JS bundle or may be opened from a different origin than the current production Worker. It is not proof by itself; the screenshot does not expose the browser URL.
- Independent live read of the production Worker `https://moneyball-global.damianwalus3.workers.dev/api/d1/health` returned `ok=true`, `schema_ready=true`, with main, predictions_a, predictions_b and odds each ready at 37/37 and no missing tables.
- Independent unauthenticated GET to `/api/d1/coupon-page-data` returned HTTP 401. This confirms that the public route is reachable and correctly protected; it does not prove an authenticated user's read is successful.
- Public `/login` route returned the MONEYBALL GLOBAL 2.0 login page successfully.
- Do not claim user-specific coupon loading or coupon persistence is fixed until an authenticated Android GET succeeds. The exact host/origin used by the installed Android app is still not visible in the screenshot.
