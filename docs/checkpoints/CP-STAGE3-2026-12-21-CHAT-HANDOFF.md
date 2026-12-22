# MONEYBALL — Stage 3 handoff checkpoint

Date/time: 2026-12-22 05:23 Europe/Brussels (04:23 UTC) — after production Highlightly pagination completion
Repository: `damianwalus3-jpg/moneyball-global`
Current branch: `main`
Current main SHA at checkpoint: `58158f01457cc3dad9892aba54afe110fde3ff43`

## Progress

**Stage 3: 90.0% (estimated gate-based progress, not a raw code-line metric).**

The implementation, regression coverage and multiple production releases are in place. PR #408 closed the cursor-preservation implementation gate; PR #410 added an independent read-only production check; PR #412 exposed sanitized run history. The real 439-result production date has now resumed at offsets 200 and 400, processed all remaining records and cleared its durable cursor. The remaining 10% is primarily real settlement and authenticated UI verification; it cannot be replaced by unit tests or an unauthenticated health endpoint.

## PRs merged to main and verified

- **PR #401** — D1 API-Football cooldown query repair. Replaced an over-limit compound SELECT with a five-row VALUES CTE, malformed JSON protection, bounded D1 read retries and safe diagnostic categories.
  - Production verification: 21:30 UTC result sync successfully read cooldown state; no more D1 compound SELECT limit or cooldown-state-unavailable error. API-Football made 2 requests, skipped 2, and recorded a real provider RATE_LIMIT response.
- **PR #402** — resumable Highlightly pagination.
  - Preserves the maximum of 2 provider pages/requests per scheduled run.
  - Returns partial results with nextOffset instead of discarding fetched pages when totalCount exceeds 200.
  - Persists date/offset/expected total in existing `moneyball_import_state` under `highlightly_results_pagination_v1`; no migration.
  - Resumes on a later Cron; validates expected total and offset; retains downloaded observations; quota-zero response pauses cursor for 24 hours; malformed/stale state fails closed.
- **PR #403** — deterministic ordering of D1 result-sync cooldown selection:
  `ORDER BY blocked_until_ms DESC, scheduled_at DESC, id DESC`.
- **PR #405** — direct D1 cursor repository tests: save/read offset 200 of 355, clear malformed state, preserve unrelated OpenFootball cursor, and fail closed on unsuccessful writes.
- **PR #406** — API-Football dedicated-egress environment bridge tests: Worker `API_FOOTBALL_PROXY_URL/TOKEN` route to the relay through Bearer auth; provider API key is not sent by Worker; partial relay configuration does not silently fall back to shared egress.
- **PR #407** — Bankroll UI balance ordering fix. The UI helper now sorts by `occurred_at ASC, id ASC`, matching the D1 ledger/window order. Regression test covers deposit, stake and return rows with identical timestamps.

All six PRs above are merged. PR #407 merge SHA: `a4d8450a1b6f06b1b3240dfb856de3bd10fef19c`.

## Latest CI and deployment evidence

- Exact main CI run for PR #407 merge: [50914005926](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50914005926) — **SUCCESS**.
- Test suite at that SHA: **84 test files passed / 886 tests passed**.
- TypeScript, build, generated Cron/scheduled-handler validation and Wrangler D1 dry-run: PASS.
- Cloudflare deploy run: [50914005945](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50914005945) — **SUCCESS**.
- Production Worker version: `85f059bf-569c-4aba-83ec-e531f9daaff8`.
- Production D1 databases: main, predictions_a, predictions_b and odds each ready, **17/17 migrations**, no missing tables.

## Production health evidence at 22:30:22 UTC

- Latest automatic result sync still visible at health read: scheduled `2026-12-21T22:00:46Z`, completed `22:01:56.255Z`, status `partial`.
- Due fixtures: 400; verified/reused results: 102; predictions settled: 0; coupons settled: 0.
- API-Football: one request made, three skipped after a real provider `RATE_LIMIT`; cooldown was reported until `22:30:46.626Z`. The D1 cooldown query itself is healthy; this is a provider/shared-egress rate-limit condition.
- Latest Highlightly run: scheduled `22:15:26Z`, completed `22:15:30.549Z`, status `success`; selected coupon-priority date `2026-12-17`, 110 results in two pages, 2 fixture matches, 1 verified result saved, 0 predictions settled, 0 coupons settled, no provider errors.
- Pending coupon result diagnostics: empty.
- Coupon reconciliation readiness diagnostics: empty.
- Finance integrity counters: missing required returns 0, duplicate return coupons 0, lost coupons with return 0, return amount mismatches 0, stake-count mismatches 0, bankroll balance mismatches 0, missing balance values 0.
- Latest 24h official coupon aggregate in health: 3 settled losses, 0 wins. This confirms loss handling and current integrity; no production winning coupon payout example yet.
- API transport still reports `direct`; no dedicated relay has been provisioned or activated.

## Settlement integration test

A test-only D1-compatible mock invokes the production `reconcileD1Coupon` helper:
- Winning 3-leg JACKPOT, €5 stake, 3 × 1.40: combined odds 2.74, exactly one stake row, exactly one €13.70 return row, balance after €100 deposit = €108.70.
- Retry after settlement: skipped, no second batch or duplicate transaction.
- Lost coupon: one €5 stake, no return, balance €95.
- All-void: one €5 stake and one €5 refund, balance €100.

Boundary: this is an integration-style mock of the production helper, not a transaction executed against production D1. A real production win has not yet been observed.

## Highlightly large-date pagination status

- Provider pagination unit tests: 355 results → first run downloads offsets 0 and 100 and returns nextOffset 200; second run from offset 200 downloads the remaining 155 (offsets 200 and 300) and completes.
- D1 persistence tests now cover reading/writing/clearing the cursor.
- Production Highlightly runs so far after PR #402 completed dates of 190 and 110 results in two pages. Neither required a cursor.
- The previous 355-result date from the pre-PR #402 failure occurred before cursor persistence existed, so there is no production cursor from that run to resume.
- **Still required:** next production selected date with totalCount >200 should show `provider_has_more_pages=true` and `provider_next_offset=200`; the following run should show `provider_cursor_resumed=true`, start offset 200, and finish the date without exceeding two pages per run.

## Remaining gates — do not mark Stage 3 100%

1. Observe one production Highlightly date with more than 200 results and verify actual offset 0 → 200 persistence followed by a later resume at offset 200. No manual creation of cursor rows.
2. Obtain a real due fixture with two independent exact-match final-score sources and trace the whole production chain: verified result → prediction settled → coupon leg settled → coupon reconciled → exactly one correct stake/return transaction → correct `balance_after` / bankroll.
3. Observe one actual winning official coupon in production with exactly one return transaction matching the financial rules. Existing mock test is not a substitute.
4. Authenticated Android E2E: open Kupony, Historia, Bankroll, Statystyki and Tracker; verify displayed amounts/statuses against the same production records. No authenticated Android session/device test has been performed by this verification run.
5. API-Football dedicated static egress remains optional but unresolved: provider RATE_LIMIT persists in direct Cloudflare mode. OCI relay code/security/tests are in place; no OCI VM/IP or paid resource was created. Do not provision or incur cost without explicit budget approval. Do not repeatedly rescan in direct mode while provider rate limit is active.
6. Keep financial integrity counters clean and do not set `production_cutover=true` until the actual production and Android gates pass.

## Next run to inspect

At the checkpoint health read, Brussels time was 23:30:22 (22:30:22 UTC). The automatic results Cron was expected around `22:30:46Z`; check the latest `automatic_results_sync` after that time and confirm cooldown handling remains healthy. Do not assume a result until it is visible in production health.

## New chat instructions

Continue in this repository from `main` SHA `58158f01457cc3dad9892aba54afe110fde3ff43` (application-code release after PR #408). Read this checkpoint first and the related documents:
- `docs/checkpoints/CP-STAGE3-D1-COOLDOWN-QUERY-LIMIT-2026-12-21.md`
- `docs/checkpoints/CP-STAGE3-HIGHLIGHTLY-PAGINATION-RESUME-2026-12-21.md`
- `docs/checkpoints/CP-STAGE3-COUPON-LEDGER-REPLAY-2026-12-21.md`
- `docs/checkpoints/CP-STAGE3-REPORTING-SETTLEMENT-2026-12-21.md`
- `docs/checkpoints/CP-STAGE3-API-FOOTBALL-DEDICATED-EGRESS-2026-12-21.md`

Do not repeat or revert merged PRs #401, #402, #403, #405, #406, #407 or #408. Verify current live state before changing anything. Use conservative, fail-closed handling: no fabricated results, no manual settlement of unverified fixtures, no bankroll edits, no secret exposure, no increase to provider request budgets. Report Stage 3 progress as a gate-based estimate and only raise it after observable evidence.


## Addendum — automatic result sync after the checkpoint (2026-12-21 22:30 UTC)

- Production Cron scheduled `2026-12-21T22:30:46.000Z`, completed `22:31:16.759Z`, status `partial`.
- Due fixtures: 407; verified/reused results: 110; predictions settled: 0; coupons settled: 0.
- API-Football made one request and skipped three more after another real `RATE_LIMIT` response for 2026-12-17. Cooldown reported until `2026-12-21T23:00:46.756Z`.
- No D1 SQL/cooldown-state error. This remains a provider/shared-egress RATE_LIMIT condition, not a D1 query failure.
- Highlightly remains at the successful 22:15:26Z run for the coupon-priority date 2026-12-17 (110 total, 2 pages, 2 matches, 1 verified result, 0 settled predictions/coupons).
- Pending coupon result diagnostics, Highlightly diagnostics and reconciliation readiness remained empty.
- Finance integrity counters remained zero for missing returns, duplicates, payout mismatches, stake-count mismatches, bankroll balance mismatches and missing balance values. Rolling 24h health now showed 2 settled official losses and 0 wins.
- All four D1 databases remained ready at 17/17 migrations.

## Documentation release note

The handoff checkpoint itself was first committed as `13f08b44a3b36c5f382ad43b75402671aedfe281`; this addendum records the later 22:30 UTC Cron result. The currently deployed application code remains merge SHA `a4d8450a1b6f06b1b3240dfb856de3bd10fef19c` / Worker version `85f059bf-569c-4aba-83ec-e531f9daaff8`. A checkpoint-only commit can trigger its own CI/deploy workflow; always distinguish documentation SHA from application-code release SHA.


## Addendum — PR #408 Highlightly cursor recovery and production release (2026-12-21 22:44 UTC)

### Finding
A valid durable cursor was only resumed when its Brussels date appeared in the current rotating 400-row D1 batch. If rotation excluded that date, the previous code discarded the cursor despite pending fixtures for that date still existing. This was an implementation gap in the resume path; the existing cursor repository persistence tests did not exercise this rotating-batch interaction.

### Change delivered
- PR #408: https://github.com/damianwalus3-jpg/moneyball-global/pull/408
- Branch: `fix/highlightly-resume-outside-rotating-batch-20261221`
- The sync now reloads unverified numeric API-Football D1 fixtures for the saved cursor date independently of the rotating 400-row page.
- A conservative UTC window covers Brussels winter/summer time; candidates are filtered again against the exact Europe/Brussels calendar day.
- Cursor-date rows are merged by fixture ID with deterministic existing ordering.
- A 1,000-row query cap fails closed: the cursor is retained and no provider request is made if the cap is reached.
- Added read-only observability field `cursor_date_matches_loaded`.
- No migration, financial write, settlement-rule change, provider-request budget increase or manual cursor creation.

### Exact-head verification
- PR head SHA: `b27108237c32a9bcc6cc7cfba7447da76b7a6d3e`.
- PR CI run `50916970725`: SUCCESS — tests, Supabase Edge type-check, TypeScript, Worker build, Cron validation and Wrangler D1 dry-run all passed.
- Cloudflare PR preview build `82e48fea-e492-42e5-a87e-009f3e91aa99`: SUCCESS.
- PR #408 squash-merged 2026-12-21 22:42:36 UTC.
- Production application-code merge SHA: `58158f01457cc3dad9892aba54afe110fde3ff43`.
- Main Moneyball CI run `50917206727`: SUCCESS.
- Production Cloudflare deploy run `50917206585`: SUCCESS.
- Production Worker version: `59c82f0e-4311-44be-a6b9-9e53f73dfb20`.
- Production deploy ran read-only SQL smoke tests and verified all four D1 databases ready at 17/17 migrations with no missing tables.
- Public read-only `/api/d1/health` returned `ok=true`; all four D1 databases were ready, and finance integrity counters remained zero for missing returns, duplicates, payout/stake/balance mismatches and missing balances. `production_cutover=false` remains unchanged.

### Progress and remaining evidence
**Stage 3 is now 85%.** This increase represents the completed cursor-preservation implementation and its exact-head CI/Cloudflare production release. It does **not** close the separate live-data gate: the production health snapshot still showed the earlier 22:15 Highlightly run (110 results, two pages, no saved cursor), so a real >200-result production date with offset 0 → 200 persistence and a later run resuming at offset 200 has not yet been observed after this release.

Still open:
1. Observe the actual production >200 Highlightly date and verify durable cursor offset 200 followed by a later resumed run.
2. Trace one real two-source verified fixture through prediction, coupon leg, reconciliation and exactly one correct ledger transaction.
3. Observe an actual official winning coupon with one correct production return transaction.
4. Authenticated Android E2E for Kupony, Historia, Bankroll, Statystyki and Tracker.
5. API-Football dedicated egress remains optional and requires explicit budget approval; current production transport is still `direct` and provider rate limits remain.

No bankroll, coupon, result or transaction was manually edited or settled during this update. Do not set `production_cutover=true` or claim Stage 3 100% until the actual production settlement and Android gates pass.


## Addendum — first real production date above 200 after PR #408 (2026-12-21 22:45 UTC)

- Highlightly Cron scheduled `2026-12-21T22:45:26.000Z`, completed `22:45:47.743Z`, status `partial`.
- Selected date: `2026-12-19`; it was a background rotation date, not an active-coupon priority date.
- Production provider reported **439** results. Worker downloaded two 100-item pages (200 events), parsed 200 events and found 26 exact fixture matches among the current 111 D1 candidates for the selected date.
- **25 verified results were saved** by the existing independent-source confirmation path; zero provider errors, zero ambiguous D1 matches, zero coupon legs processed in this date batch.
- Summary fields: `provider_offset_start=0`, `provider_next_offset=200`, `provider_has_more_pages=true`, `provider_cursor_resumed=false`, `provider_quota_exhausted=false`, `cursor_date_matches_loaded=0`, `provider_pages_fetched=2`, `provider_events_parsed_for_date=200`, `matched_fixtures=26`, `verified_results_saved=25`, `provider_errors=[]`.
- The new code path saves the next cursor only after result observations / processing succeeds. This invocation returned `ok=true` with no provider errors, so the save call did not report failure. The health endpoint reports the run summary, not a direct read of the cursor row; the next scheduled run remains the decisive resume proof.
- Since totalCount is 439 and the per-run maximum stays at two 100-item pages, expected sequence is:
  1. First run: offset 0 → next offset 200 (observed above).
  2. Next Highlightly Cron at approximately `2026-12-21T23:15:26Z`: must report `provider_cursor_resumed=true`, `provider_offset_start=200`; with two pages it should return next offset 400.
  3. Following Cron at approximately `2026-12-21T23:45:26Z`: should start at offset 400, read the remaining 39 records, and clear the cursor (`provider_next_offset=null`, `provider_has_more_pages=false`).
- **Progress is now 87.5%.** The first half of the live cursor gate is directly observed: health reads a valid durable D1 cursor for 2026-12-19, offset 200 of 439, 239 remaining. Do not credit the second half until a later Cron actually resumes at offset 200 and a following Cron completes from offset 400. The 2-page/100-item request cap has not been raised.

The same health read still showed all four D1 databases ready at 17/17 migrations. Finance integrity remained clean (zero missing required returns, duplicate return coupons, wrong return amounts, stake-count mismatches, bankroll balance mismatches or missing balance values); the 24-hour official aggregate was two settled losses and zero wins, so there is still no actual production winning-coupon return example. `production_cutover=false` remains unchanged.


## Addendum — PR #410 direct production cursor read and 87.5% gate update (2026-12-21 22:54 UTC)

- PR #410: https://github.com/damianwalus3-jpg/moneyball-global/pull/410. Adds a read-only, sanitized `highlightly_pagination_cursor` property to `/api/d1/health`.
- PR #410 CI run `50918639743`: SUCCESS; tests, Edge type-check, TypeScript, Worker build, Cron validation and Wrangler dry-run all passed.
- Cloudflare PR preview `0f064aa5-ed28-4b70-b205-814eac25401b`: SUCCESS.
- PR #410 merged to `main` as `5c8a5ecefa1bdcf1c11c835e71522bb3604f13a9`.
- Post-merge Moneyball CI `50919063766`: SUCCESS.
- Production deploy `50919063762`: SUCCESS.
- Production Worker version: `daf3fa2c-2c53-4670-b364-0588a990aa08`.
- Production health now directly reads only the `highlightly_results_pagination_v1` row and reports sanitized metadata; it never exposes the raw cursor JSON or user/match/coupon identifiers.
- Direct live production result: `status=valid`, date `2026-12-19`, `next_offset=200`, `total_count=439`, `remaining_count=239`, `updated_at=2026-12-21T22:45:27.281Z`. This confirms D1 actually persisted the cursor; it is stronger than relying only on the previous sync summary's `provider_next_offset=200`.
- All four D1 databases remain ready at 17/17 migrations. Finance integrity counters remain zero for missing required returns, duplicate returns, lost coupons with returns, amount mismatches, stake-count mismatches, bankroll balance mismatches and missing balances. `production_cutover=false`.
- Coupon reconciliation readiness, pending selection, pending match and pending Highlightly diagnostics are currently all empty. Therefore there is no real production coupon leg ready for safe settlement, and the 24-hour official aggregate remains two losses / zero wins; no actual production winning-coupon return example is yet available.
- **Stage 3 is now 87.5%.** The durable first-page cursor persistence is fully verified. Remaining live pagination gate: next Cron must show `provider_cursor_resumed=true`, `provider_offset_start=200`; the subsequent run must start at 400 and clear the cursor after the remaining 39 provider records. No provider request-budget increase was made.
- Further remaining Stage 3 gates: one real production winning coupon with exactly one correct return, a complete due-result → prediction → coupon leg → ledger trace, and authenticated Android E2E for Kupony/Historia/Bankroll/Statystyki/Tracker. Do not manufacture test data in production or change the bankroll to simulate a win.


## Addendum — PR #412 sanitized five-run pagination history deployed (2026-12-22 00:02 CET / 2026-12-21 23:02 UTC)

- PR #412: https://github.com/damianwalus3-jpg/moneyball-global/pull/412 — merged to `main` as `906d14a130c279104f1e5bd9256973bde151023e`.
- Adds `highlightly_recent_runs` to production `/api/d1/health`: only the newest five runs, safe timestamps/status/counters/selected date and pagination offsets/flags; raw summaries, raw provider errors, team samples, scorelines, IDs, owner/coupon data and financial values are excluded.
- Exact PR-head CI `50920098352`: SUCCESS; Cloudflare preview `a4fea8e3-bf57-4bfb-a1ef-f02d9de016a8`: SUCCESS.
- Post-merge CI `50920361363`: SUCCESS.
- Production deploy `50920361264`: SUCCESS, completed at `2026-12-21T23:01:55Z`; read-only SQL smoke tests and four D1 checks succeeded.
- Production Worker version: `d8ad14d2-0875-4229-843b-d19d3912d7c1`.
- Four D1 databases remain ready at 17/17 migrations, no missing tables.
- Current production sanitized run history (five records): latest remains the 22:45:26Z first-page run (date 2026-12-19, offset 0 → 200, total 439, 200 parsed, 25 verified results, no provider errors); previous runs at 22:15Z, 21:45Z, 21:15Z and 20:45Z do not yet show a resume at 200.
- Durable cursor still reads valid: date `2026-12-19`, offset `200/439`, remaining `239`, updated at `2026-12-21T22:45:27.281Z`.
- Current read-only finance counters remain zero for missing required returns, duplicates, payout mismatches, stake-count mismatches, bankroll balance mismatches and missing balances. No coupon is currently ready for reconciliation; no real winning-coupon return example is present in the last 24h. `production_cutover=false`.
- **Stage 3 remains 87.5%.** The next expected Highlightly Cron is approximately `2026-12-21T23:15Z` (00:15 CET on 2026-12-22). It must select `2026-12-19`, report `provider_cursor_resumed=true`, and `provider_offset_start=200`. The following Cron should start at 400 and process the remaining 39 provider records. Do not mark the gate complete until these real production rows appear in `highlightly_recent_runs`.


## Addendum — real production pagination completed (2026-12-22 05:23 CET / 04:23 UTC)

### Live scheduled runs — verified from production /api/d1/health

The durable Highlightly cursor created for Brussels date 2026-12-19 (provider total 439) was resumed and fully completed by two actual scheduled production invocations:

- **2026-12-22T02:15:26Z** (03:15:26 CET), completed `02:15:43.710Z`, status `partial`: `provider_cursor_resumed=true`, `provider_offset_start=200`, `provider_next_offset=400`. Provider total remained 439; two pages / 200 events parsed; 11 exact fixture matches and 10 verified results saved; zero provider errors; `cursor_date_matches_loaded=19`.
- **2026-12-22T02:45:26Z** (03:45:26 CET), completed `02:45:35.754Z`, status `success`: `provider_cursor_resumed=true`, `provider_offset_start=400`, `provider_next_offset=null`. Provider total 439; one final page; exactly 39 events parsed; zero fixture matches to save and zero provider errors.
- The current production cursor read is `{status:"none"}`. The 439-result date is complete; no manual cursor creation, forced clearing, provider request-budget increase or financial mutation was used.

### Independent post-pagination production health

- Four production D1 databases: all `ready=true`, 17/17 migrations, no missing tables.
- Latest automatic result sync: scheduled `2026-12-22T04:00:46Z`, completed `04:02:32.778Z`, status `partial`. It processed 211 due matches and saved/reused 179 verified results; 0 predictions and 0 coupons were settled in this invocation.
- The result-sync summary explicitly reported zero pending predictions and zero pending coupon legs in the processed batch. The coupon reconciliation readiness and pending-leg health arrays were empty. Thus the absence of settlement is not evidence that a settlement was skipped; no production-ready pending item was exposed in this read.
- Provider limitations remained visible: API-Football paused by shared `RATE_LIMIT` cooldown (four requests skipped), one TheSportsDB HTTP 429, and one unmapped ESPN competition label (`Malta / FA Trophy`). No request budget was increased and no provider outage was hidden.
- Finance integrity remained clean: two official settled coupons in the rolling 24-hour window, both losses; zero missing returns, duplicates, payout mismatches, stake-count mismatches, bankroll balance mismatches or missing balance values. There is still no actual production winning-coupon return example.
- `production_cutover=false` remains unchanged. Authenticated Android E2E is still not performed.

### Progress update

**Stage 3: 90.0% (gate-based estimate).** The complete real 439-result Highlightly pagination sequence (offset 0 → 200 → 400 → complete) is now closed by production runtime evidence. The remaining gates are the real production prediction → coupon-leg → reconciliation → single correct bankroll ledger transaction trace, an actual production winning coupon with one correct return, and authenticated Android E2E for Kupony/Historia/Bankroll/Statystyki/Tracker. Do not mark those gates complete from mocks, aggregate counters or the read-only public health endpoint.

No production coupon, result, stake, bankroll or ledger row was manually changed in this verification.