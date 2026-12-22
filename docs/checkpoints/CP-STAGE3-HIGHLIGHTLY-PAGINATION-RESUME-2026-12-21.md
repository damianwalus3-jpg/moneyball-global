# Stage 3 — resumable Highlightly pagination

Date: 2026-12-21 (Europe/Brussels)

## Production evidence

- PR #401 is merged and deployed; main includes the D1 five-term cooldown query fix.
- First post-PR #400 Highlightly run: `2026-12-21T21:15:26Z`, completed `21:15:35.657Z`, status `blocked`.
- The selected Highlightly date was `2026-12-20`, selected as an active-coupon priority date.
- Four active-coupon matches belonged to that selected date.
- The provider returned `totalCount=355`.
- Moneyball intentionally caps Highlightly at two 100-item pages per run, so only 200/355 could be read. The old code threw `HIGHLIGHTLY_PAGE_BUDGET_EXCEEDED:200/355`, causing the 200 fetched events to be discarded and no offset to be saved.

## New change on a separate branch

Branch: `fix/highlightly-resume-two-page-pagination-20261221`

1. Preserve the existing maximum of two Highlightly requests per scheduled run (the existing 96-requests/day plan budget).
2. Return a partial page batch with a `nextOffset` instead of throwing when more pages remain.
3. Persist a versioned cursor in the existing `moneyball_import_state` table under dataset `highlightly_results_pagination_v1`. No new table or D1 migration is required.
4. Save the cursor only after observations and settlement processing for the downloaded pages complete successfully.
5. The next scheduled run resumes the same date at the saved offset and verifies that `totalCount` is unchanged. If it changed, clear the stale cursor and restart the date on the next scheduled run rather than skipping records.
6. If the provider explicitly reports zero requests remaining, retain the cursor and downloaded rows, then conservatively pause that cursor for 24 hours to avoid repeated exhausted-quota calls.
7. If a cursor is malformed, stale (older than 36 hours), no longer present in the eligible date batch, or no longer needed, clear it safely.
8. Highlightly runs with remaining pages are recorded as `partial`, with audit fields `provider_offset_start`, `provider_next_offset`, `provider_has_more_pages`, `provider_cursor_resumed` and `provider_quota_exhausted`.

## Test plan

- 140 results still finish in two pages.
- A 355-result date returns exactly 200 items and next offset 200 in the first run.
- Resuming from offset 200 fetches offsets 200 and 300, returns the remaining 155 items, and clears the cursor.
- A zero remaining-quota header returns the downloaded page and preserves a next offset without another request.
- Cursor parsing rejects malformed dates, malformed JSON, non-positive/complete offsets and stale entries.
- Existing total-change and offset mismatch guards remain in place.

## Safety and settlement requirements

- No increase to the two-page scheduled request budget.
- No relaxation of exact team order, Brussels calendar date, kickoff tolerance or dual-source score agreement.
- A Highlightly row alone never settles a coupon; FootyNomad and Highlightly must agree.
- A cursor is only transport pagination state; it contains the date, next offset, expected total, timestamp and optional quota pause, not team names, scores, coupon IDs, owner IDs or financial data.
- The existing D1 cooldown remains fail-closed.

## Release gates

- Full CI (83 test files), TypeScript, build, Cron handler validation and Wrangler D1 dry-run must pass.
- Merge and deploy only after CI passes.
- Verify a live Highlightly run for 2026-12-20 resumes at offset 200 and finishes the remaining 155 results without exceeding two requests in that run.
- Verify observations from the remaining page are stored and only exact dual-source matches can settle.
- The next main result-sync scheduled run at 21:30 UTC is still the first post-PR #401 production verification of the D1 cooldown query.
- Authenticated Android E2E for Coupons, History, Bankroll, Statistics and Tracker remains required.
- Do not set `production_cutover=true` or claim Stage 3 100% before those gates pass.


## Additional correctness guard

- Each returned page must contain exactly `min(pagination.limit, totalCount - offset)` records before its offset can advance. A short/incomplete page is rejected with `HIGHLIGHTLY_PAGINATION_PAGE_INCOMPLETE`; no cursor is saved for that run.
- Page limit is read from the provider response and is capped at 100. The cursor supports provider-defined page increments instead of assuming every API response uses exactly 100.
- The first downloaded page(s) are persisted as exact rows in `moneyball_highlightly_observations`. Main automatic result sync loads those fresh stored observations through `getD1FreshHighlightlyResults` and uses them only as one independent confirmation candidate alongside FootyNomad, ESPN, OpenLigaDB, OpenMatchday and other sources. The separate pagination cursor therefore does not make earlier pages disappear from later settlement attempts.

## Latest test coverage

- 355-result first run returns 200 records and offset 200 after exactly two requests.
- Resumed run starting at offset 200 fetches offsets 200 and 300, returns the remaining 155 records and no next cursor.
- A zero remaining quota header stops after the current page and returns the next offset for a 24-hour pause.
- Incomplete page record counts are rejected before the offset advances.
- Cursor validation rejects malformed JSON, impossible dates, non-positive offsets, completed offsets, invalid backoff timestamps and cursors older than 36 hours.


## PR #402 merge and production release

- PR #402 merged at `2026-12-21T21:41:04Z`, main commit `7a7d41cc4f3fd232ad1a03688edfec548b87728c`.
- Full PR CI: **83 test files PASS, 876 tests PASS**, TypeScript PASS, build PASS, Cron handler check PASS, Wrangler D1 dry-run PASS.
- Cloudflare deploy completed successfully. Production Worker version: `6785a67a-1813-4eff-9437-1251d48ab2ab`.
- All four production D1 databases verified ready with 17/17 migrations and no missing tables.
- The first post-deploy Highlightly Cron is scheduled for `2026-12-21T21:45:00Z`; it is not due until 21:45 UTC. Current Brussels time at this checkpoint was 22:43 (21:43 UTC), so pagination resume has not yet been runtime-verified.
- Expected first-resume fields: `provider_cursor_resumed=true`, `provider_offset_start=200`, `provider_next_offset=null`, `provider_pages_fetched<=2`, and the selected date `2026-12-20` if its active coupon obligations remain due. A mismatch or changed provider total must not skip data.


## First post-deploy Highlightly run — 2026-12-21 21:45 UTC

- Scheduled at `2026-12-21T21:45:26.000Z`, completed `21:45:34.802Z`, status `success`.
- Selected date: `2026-12-18` (background rotation, not an active-coupon priority date).
- Provider returned `totalCount=190`; two pages fetched, complete date returned:
  - `provider_offset_start=0`
  - `provider_next_offset=null`
  - `provider_cursor_resumed=false`
  - `provider_has_more_pages=false`
  - `provider_quota_exhausted=false`
  - no provider errors.
- 0 fixtures matched and 0 results settled during this run.
- This confirms the new Worker executes Highlightly successfully and a date fitting within 200 results now completes rather than hitting the old unconditional page-budget error.
- This does not yet test resuming a date above 200. The earlier failed 21:15 run happened before PR #402 was deployed and, by design, did not have a saved cursor. The first later date with `totalCount>200` must produce a partial cursor and the next invocation must show the saved offset in `provider_cursor_resumed=true`.
- Production health still showed zero pending coupon leg diagnostics after the 21:30 main result sync, so no active coupon legs were waiting at the time of this 21:45 read. The large-date pagination test can still be validated on the general result queue if the same 355-item date is selected.


## Additional D1 cursor persistence coverage prepared on a follow-up branch

The PR #402 suite already covered the provider page algorithm and cursor parser. A final audit found that the durable D1 repository functions were not directly exercised.

The follow-up branch:
- Exports the internal `readD1HighlightlyPaginationCursor`, `saveD1HighlightlyPaginationCursor` and `clearD1HighlightlyPaginationCursor` functions for direct testing; production logic is unchanged.
- Adds a D1-compatible in-memory mock for the existing `moneyball_import_state` table.
- Verifies that a saved date / offset 200 / total 355 is read back exactly on a later invocation.
- Verifies that malformed/stale state is cleared and not resumed.
- Verifies that clearing the Highlightly cursor does not delete the unrelated OpenFootball archive import cursor.
- Verifies that a failed D1 cursor write throws `HIGHLIGHTLY_PAGINATION_CURSOR_SAVE_FAILED` instead of silently advancing.

This closes a test-coverage gap in the D1 cursor repository layer. It does not replace the required live production test of a selected date above 200 records, which must still show offset 0 → 200 and then a later run resuming from the stored offset.


## Addendum — PR #408 protects saved cursors across rotating 400-row D1 batches (2026-12-21)

### Root cause and correction
A saved cursor was previously considered resumable only when its Brussels date happened to exist in the current rotating 400-row D1 candidate page. If rotation excluded that date, the implementation cleared the valid cursor even though pending fixtures for that date still existed. PR #408 fixes that interaction:
- Reads the pending numeric API-Football fixtures for the saved cursor date independently of the rotating 400-row batch.
- Uses a conservative UTC date window covering CET/CEST and performs a final exact `Europe/Brussels` date filter.
- Merges candidates by fixture ID.
- Fails closed if the cursor-date query reaches the 1,000-row cap: it makes no provider request and keeps the existing cursor.
- Exposes `cursor_date_matches_loaded` for the next run's audit.
- Does not change the two-page/200-result per-run request cap, result confirmation rules or settlement logic.

PR #408:
- PR head `b27108237c32a9bcc6cc7cfba7447da76b7a6d3e`; merged to main as `58158f01457cc3dad9892aba54afe110fde3ff43`.
- Exact-head CI SUCCESS; Cloudflare preview SUCCESS; post-merge Moneyball CI SUCCESS; production deploy SUCCESS.
- Production Worker version: `59c82f0e-4311-44be-a6b9-9e53f73dfb20`.
- Four D1 databases: ready, 17/17 migrations, no missing tables.

### First large-date production cursor run — 2026-12-21 22:45 UTC
- Scheduled `22:45:26.000Z`, completed `22:45:47.743Z`, status `partial`.
- Selected date: `2026-12-19`; total provider results: **439**.
- Downloaded two pages / 200 events, found 26 exact fixture matches among 111 D1 candidates, saved 25 verified results, no provider errors.
- Observed fields: `provider_offset_start=0`, `provider_next_offset=200`, `provider_has_more_pages=true`, `provider_cursor_resumed=false`, `cursor_date_matches_loaded=0`, `provider_pages_fetched=2`, `provider_events_parsed_for_date=200`, `matched_fixtures=26`, `verified_results_saved=25`, `provider_errors=[]`.
- The new code saves cursor state only after observations and result processing succeed. The run returned `ok=true` without provider errors. After PR #410, production health independently reads and validates the durable cursor row; it confirms date `2026-12-19`, offset `200/439`, remaining `239`, updated at `2026-12-21T22:45:27.281Z`. The next Cron must still prove runtime resume.
- Expected next runs (fixed two-page cap remains):
  - `2026-12-21T23:15:26Z`: resume `provider_offset_start=200`, `provider_cursor_resumed=true`; expected next offset 400.
  - `2026-12-21T23:45:26Z`: resume offset 400; read remaining 39 events; clear cursor (`provider_next_offset=null`, `provider_has_more_pages=false`).
- Direct cursor persistence is now verified, so Stage 3 is 87.5%. Until the next Cron shows `provider_cursor_resumed=true` with `provider_offset_start=200`, and the following Cron completes the remaining 39 rows from offset 400, the live pagination gate is still only partially complete. Do not raise progress further on the first-page observation alone.


## Addendum — PR #410 direct durable cursor confirmation (2026-12-21 22:54 UTC)

- PR #410 merged to main as `5c8a5ecefa1bdcf1c11c835e71522bb3604f13a9`; production deploy SUCCESS; Worker version `daf3fa2c-2c53-4670-b364-0588a990aa08`.
- Exact production health read returned `highlightly_pagination_cursor={status:"valid",date:"2026-12-19",next_offset:200,total_count:439,remaining_count:239,updated_at:"2026-12-21T22:45:27.281Z"}`.
- This proves the 200/439 cursor was actually persisted to D1, not merely reported by the provider-run summary.
- Next required Cron: resume at offset 200 (`provider_cursor_resumed=true`), then next run at offset 400 reads the remaining 39 records and clears the cursor.
- Stage 3 gate-based estimate: **87.5%**. Do not raise to 90% until the live resume is observed; do not mark pagination fully complete until the 439-result date is finished.


## Addendum — sanitized run history makes post-clear pagination auditable (2026-12-22 00:02 CET)

- PR #412 merged as `906d14a130c279104f1e5bd9256973bde151023e` and deployed to production; Worker `d8ad14d2-0875-4229-843b-d19d3912d7c1`.
- `/api/d1/health` now returns at most five sanitized recent Highlightly Cron summaries. Pagination offsets, total count, resume flag, pages, event count and aggregate error count are visible; raw summary/errors, team names, scores, owner/coupon/user IDs and financial values are not.
- Current five-run production history still has only the first-page 439-result run (offset 0, next 200) and earlier unrelated dates; no offset-200 resume has occurred yet.
- Durable cursor remains valid at `2026-12-19 / 200 of 439 / 239 remaining`.
- Expected next scheduled run: `2026-12-21T23:15Z` (2026-12-22 00:15 CET). It must report `provider_cursor_resumed=true`, `provider_offset_start=200`, and expected `provider_next_offset=400`; the following run should start at 400 and clear the cursor after 39 remaining events.
- The 100-item page size and maximum two pages per run remain unchanged. No provider quota increase, D1 mutation, settlement or bankroll edit occurred in this update.
- Stage 3 remains **87.5%** until the resume is observed in production. A unit-test fixture with offset 200/400 is not production evidence.


## Production completion — 439-result pagination fully resumed and cleared (2026-12-22)

- Production `/api/d1/health` was checked after the scheduled sequence; its sanitized `highlightly_recent_runs` directly exposed both later invocations for the 2026-12-19 date (provider total 439).
- Run `2026-12-22T02:15:26Z`: `provider_cursor_resumed=true`, start offset 200, next offset 400, two pages, 200 parsed events, 10 verified results saved, zero provider errors.
- Run `2026-12-22T02:45:26Z`: `provider_cursor_resumed=true`, start offset 400, next offset null, one page, 39 parsed events, zero provider errors.
- The separate read-only cursor endpoint now returns `status=none`, confirming that the durable continuation state is cleared after the last page.
- This closes the live pagination gate and supports **Stage 3 = 90.0%**. It does not close production coupon settlement, an actual winning payout, or authenticated Android E2E. Page size 100 and max two pages per run remain unchanged; no manual cursor mutation or financial write was made.