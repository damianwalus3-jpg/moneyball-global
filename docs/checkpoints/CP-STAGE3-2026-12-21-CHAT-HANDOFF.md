> **ARCHIVED / SUPERSEDED (2026-12-22).** This file preserves the historical PR #401–#420 investigation log and contains older status snapshots that are no longer current. The canonical continuation checkpoint is now [CP-STAGE3-2026-12-22-CHAT-HANDOFF.md](./CP-STAGE3-2026-12-22-CHAT-HANDOFF.md), at Stage 3 94.0%, main SHA `349c50b9dda366861d2be10bb4a2f6fd56556924`. Highlightly's 439-event pagination is closed; do not treat the older 87.5% pagination gate below as outstanding.

---

# MONEYBALL — Stage 3 handoff checkpoint

Date/time: 2026-12-22 05:23 Europe/Brussels (04:23 UTC) — after production Highlightly pagination completion
Repository: `damianwalus3-jpg/moneyball-global`
Current branch: `main`
Main SHA at checkpoint: `dbfcea3813a19e92e0bcdad4d013bd445a9803ef` (PR #419 sanitized production run-history endpoint)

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
- **PR #414** — documents the real production Highlightly cursor continuation and completion. CI + Cloudflare preview succeeded before merge; post-merge `validate`, `deploy` and Cloudflare Worker build all succeeded. Merge SHA: `a3130c90286dd3b23a2a6b8f4b1fa640dd3f1b1f`.
- **PR #415** — adds a D1-compatible end-to-end integration harness for the exported `processMatchResult` path: verified FT → prediction → coupon leg → coupon reconciliation → one stake and one return → ordered bankroll balance. Also verifies that a coupon-leg batch failure prevents the coupon ledger write and terminal match update. Exact-head tests, TypeScript, build, Cron validation, Wrangler dry-run and Cloudflare Worker build passed. Post-merge validate and deployment passed. Merge SHA: `f35efb09f9a0a10c669bcc8f12214d9aba3a3613`. This is still an in-memory test, not a live production or authenticated Android test.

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

Two isolated D1-compatible test harnesses cover distinct parts of the production settlement code:

1. A direct `reconcileD1Coupon` test helper mock checks a winning 3-leg JACKPOT (€5 stake, 3 × 1.40, €13.70 return), retry idempotency, loss without return, and all-void refund.
2. PR #415 invokes the production `processMatchResult` helper end-to-end: confirmed FT result → prediction status/profit → immutable coupon-leg selection settlement → MAIN single coupon reconciliation → one €5 stake and one €10 return → final balance €105 from €100 starting balance. A failure-path test confirms the coupon and ledger are not written and the match remains non-terminal when the coupon-leg batch fails.

Both are in-memory D1-compatible tests; neither is a live Cloudflare D1 transaction or an authenticated Android test.

The direct helper test details:
- Winning 3-leg JACKPOT, €5 stake, 3 × 1.40: combined odds 2.74, exactly one stake row, exactly one €13.70 return row, balance after €100 deposit = €108.70.
- Retry after settlement: skipped, no second batch or duplicate transaction.
- Lost coupon: one €5 stake, no return, balance €95.
- All-void: one €5 stake and one €5 refund, balance €100.

Boundary: these integration-style tests exercise production helpers against isolated D1-compatible mocks, not a transaction executed against production D1. A real production win has not yet been observed.

## Highlightly large-date pagination — production gate completed

- First live run on 2026-12-21T22:45:26Z for Brussels date 2026-12-19 persisted offset 200 of 439.
- Scheduled run 2026-12-22T02:15:26Z resumed the same cursor (`provider_cursor_resumed=true`, offset 200 → 400), parsed 200 events and saved 10 verified results; provider errors 0.
- Scheduled run 2026-12-22T02:45:26Z resumed at offset 400, parsed the final 39 records, returned `provider_next_offset=null`, and reported provider errors 0.
- The separate read-only cursor endpoint now returns `status=none`. Thus production pagination for this 439-result date is complete, without raising the page-size 100 / max-two-pages-per-run limits or manually manipulating cursor state.
- Historical 355-result pagination tests remain regression coverage; the above three actual production runs are the evidence that closes this gate.

## Remaining gates — do not mark Stage 3 100%

1. **Real production settlement trace.** Obtain a live due fixture independently verified by two exact-match final-score sources and observe the full chain: verified result → prediction settled → coupon-leg snapshot settled → coupon reconciled → exactly one correct stake/return ledger entry → correct ordered `balance_after` and bankroll. Latest health reads so far show no settled predictions/coupons in those runs; aggregate result counts are not a substitute for this trace.
2. **Real production winning coupon.** Observe at least one actual official winning coupon with exactly one return transaction matching the stored stake/odds and finance rules. The isolated in-memory tests are not a production payout.
3. **Authenticated Android E2E.** Verify Kupony, Historia, Bankroll, Statystyki and Tracker in the signed-in app against the same production records. This verification session has not authenticated into the user's Android app.
4. Keep financial integrity counters clean and do not set `production_cutover=true` until the actual production settlement, winning-payout and Android gates pass.
5. API-Football dedicated static egress remains an optional operational improvement, not an item to provision without explicit budget approval. Production still reports `direct` and shared `RATE_LIMIT`; do not provision paid infrastructure or expose API keys without permission.

## Next scheduled production runs to inspect

Latest read-only production health: automatic sync scheduled `2026-12-22T04:30:46Z`, completed `04:31:27.794Z`, status `partial`; 215 due matches, 184 verified/reused results, 0 predictions settled, 0 coupons settled, 0 pending predictions and 0 pending coupon legs in the processed batch. Three linked coupons were examined; no coupon was ready for reconciliation. API-Football remained paused by shared `RATE_LIMIT` through `04:35:11Z`, TheSportsDB returned HTTP 429, and ESPN reported two unmapped competitions (Romania / Liga I and Malta / FA Trophy). Latest finance integrity: two official losses in the rolling 24-hour window, zero winning returns, and zero missing/duplicate/mismatched returns or bankroll balances. All four D1 databases remain ready at 17/17 migrations; `production_cutover=false`.

The latest Highlightly run was scheduled `04:15:26Z`, completed successfully with 110 events and 1 verified result saved; 0 predictions/coupons settled. Next expected automatic sync is around `05:00:46Z`; next Highlightly run around `04:45:26Z`. Inspect actual health after the schedule; never manually invoke a production settlement or claim completion before its stored evidence exists.

## New chat instructions

Continue in this repository from the current `main`; the latest application/release SHA at the time of this checkpoint is `a3130c90286dd3b23a2a6b8f4b1fa640dd3f1b1f` (PR #414 documentation-only merge). Check live branch and CI before doing work. Read this checkpoint first and the related documents:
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

## Addendum — checkpoint cleanup after PR #414 (2026-12-22)

- Removed obsolete text that still described the Highlightly resume as an outstanding requirement; actual production resumption at offsets 200 and 400 and cursor clearance are already recorded above.
- Current Stage 3 gate-based estimate remains **90.0%**. The next gates are not production pagination: they are a real due-result → prediction → coupon-leg → coupon ledger trace, a real winning return, and authenticated Android E2E.
- The read-only production health endpoint has not yet exposed a current settled-prediction/coupon event that closes the full chain. PR #415 is now merged and adds the end-to-end integration-style test; it remains a D1 mock test and must not be described as a live production transaction.
- Documentation-only change. No app, production D1, coupon or finance data changed.


## Addendum — PR #415 merge and 04:30 UTC production sync (2026-12-22)

- PR #415 merged as `f35efb09f9a0a10c669bcc8f12214d9aba3a3613`; post-merge Moneyball CI validate and Cloudflare deploy both succeeded.
- The new test invokes the exported production `processMatchResult` helper through the complete result → prediction → coupon leg → coupon → ledger chain, and checks the fail-closed coupon-leg write failure path. The mock winning example is not an actual production payout.
- The actual 04:30:46Z production sync completed at 04:31:27.794Z with status `partial`: 215 due matches, 184 verified/reused results, 0 predictions and 0 coupons settled. No pending prediction or coupon leg was reported in this run; no coupon was ready for reconciliation.
- Production D1 remains 4/4 ready at 17/17 migrations. Financial integrity counters are clean; the rolling 24h has two official losses and zero wins. `production_cutover=false`.
- Stage 3 remains **90.0%**. The production settlement trace, actual winning payout and authenticated Android E2E are still open. No production finance or user record was changed.


## Production result-sync history and active coupon diagnostics — 2026-12-22 04:41 UTC

### New safe observability release

- PR #419 adds `automatic_results_recent_runs` to public read-only `/api/d1/health`, capped at 10 entries.
- The field is live after merge `dbfcea3813a19e92e0bcdad4d013bd445a9803ef`; exact-head CI and Cloudflare Worker build succeeded, and post-merge Moneyball CI run `50973950319` and Cloudflare deployment run `50973950329` both succeeded.
- Returned fields are aggregate timestamps/status/counts only: due matches, provider dates requested, verified results, void fixtures, predictions settled and coupons settled. It does not expose run IDs, owner IDs, match IDs, coupon IDs, raw provider errors or raw summary JSON.

### Live production facts from the new endpoint

- All four production D1 databases are ready with 17/17 migrations and no missing tables.
- `user_data_migrated=true`; mode remains `verified-import-parallel-cutover-pending`; `production_cutover=false` and must remain false until authenticated Android E2E, owner isolation, rollback proof and explicit approval are complete.
- Latest result sync: scheduled `2026-12-22T04:30:46Z`, completed `04:31:27.794Z`, status `partial`; 215 due, 184 verified/reused results, 0 predictions settled, 0 coupons settled.
- The ten-run history contains one recent run at `2026-12-22T00:30:46Z` that processed 404 due matches, saved/reused 368 verified results and settled **59 predictions**, but **0 coupons**. All other nine displayed runs have 0 predictions settled and 0 coupons settled.
- Current production reconciliation readiness is one aggregate row for MAIN: 2 active coupons, 2 structurally complete, 2 with pending legs, 0 with lost legs, 0 with all legs terminal and 0 ready for reconciliation.
- Pending-leg selection aggregates show one `DOUBLE_CHANCE / 1X` and one `GOALS / BTTS_YES`, each one pending leg. Aggregate match diagnostics identify both as `NOT_YET_KICKED_OFF` (2 legs total). Highlightly-specific blockers are empty. This means these two matches have not started yet; it is not evidence of a failed settlement or a finance bug. Never force them terminal or write a return.
- The last-24-hour finance integrity aggregates remain clean: two official settled coupons, both losses; 0 missing required returns, 0 duplicate returns, 0 amount mismatches, 0 stake-count mismatches, 0 bankroll balance mismatches and 0 missing balances. No actual winning production payout exists in the sample.

### PR #418 retry recovery test

- PR #418 merged as `549225d5a16c0f7d46cd1020134c2a950575246e`; the new test replays the same confirmed result after a coupon-leg batch failure and asserts that there remains exactly one stake and one return, with the expected final balance. The test is an in-memory D1-compatible mock, not a live production transaction.

### Current progress and next real event

**Stage 3 remains 90.0%.** The production result → prediction helper path now has direct recent production evidence (59 predictions settled), but the same run and all ten exposed runs report 0 coupons settled. The two current pending MAIN legs are future fixtures (`NOT_YET_KICKED_OFF`), so next verify them after their kickoffs/results via actual scheduled Cron. Do not mark the real coupon settlement gate complete until a coupon becomes terminal and production finance integrity confirms the required ledger entries. The actual winning payout and authenticated Android E2E remain open.

No production coupon, result, prediction, stake, bankroll or ledger row was manually changed.

## Addendum — kickoff window and latest production deploy (2026-12-22 04:50 UTC)

### Production releases

- PR #420 checkpoint update merged as `2bd04192e2ee7b0599c518a2be436a635d65ea71`; post-merge CI and Cloudflare deploy succeeded.
- PR #422 adds aggregate-only `earliest_kickoff_at` / `latest_kickoff_at` values to pending-coupon blocker diagnostics. Exact-head test, TypeScript, Wrangler dry-run and Cloudflare Workers build succeeded. Its first post-merge deploy was cancelled by a newer main commit; this did not roll back PR #422.
- New descendant main commit `fdc250aab4077f17d7b73a8c847a69b01d59b2fc` includes PR #422 and separately improves browser API-Football league-catalog pagination: fetch all catalogue pages, cache only complete catalogues, keep a bounded stale complete cache fallback, continue unaffected seasons, and fall back to FootyNomad when API-Football fixture payload is invalid/unavailable. Exact-head Moneyball CI, Workers Build and production deploy run `50975245417` succeeded. The scan change does not increase quotas or remove the provider cooldown.

### Current production state — read-only health, 04:50 UTC

- Four production D1 databases are ready with 17/17 migrations; `production_cutover=false`.
- The sanitized result-sync history still shows one recent production run (`2026-12-22T00:30:46Z`) with 59 predictions settled, but 0 coupons settled; all 10 exposed result-sync history rows have `coupons_settled=0`.
- Latest result sync (`2026-12-22T04:30:46Z` → `04:31:27.794Z`) processed 215 due matches and saved/reused 184 verified results, settling 0 predictions and 0 coupons. It skipped four API-Football requests due to a shared `RATE_LIMIT` cooldown, TheSportsDB returned HTTP 429, and ESPN still had unmapped Romania / Liga I and Malta / FA Trophy labels.
- Latest Highlightly run (`2026-12-22T04:45:26Z` → `04:45:36.353Z`) succeeded: selected provider date `2026-12-16`, total 140, parsed all 140, matched 1 fixture, saved 1 verified result, zero provider errors. Durable pagination cursor remains `status=none`.
- Current production reconciliation readiness: 2 active MAIN coupons, both structurally complete, 2 with pending legs, 0 with lost legs, 0 with terminal legs and 0 ready for reconciliation.
- The two pending legs are aggregate-only `DOUBLE_CHANCE / 1X` and `GOALS / BTTS_YES`. Both blockers are `NOT_YET_KICKED_OFF`. New production kickoff diagnostics expose their window: earliest `2026-12-22T19:00:00Z`, latest `2026-12-22T20:00:00Z` — **20:00–21:00 Europe/Brussels**. No fixture/team/coupon identifier is exposed. Do not mark the legs terminal or book any stake/return before verified FT results.
- Financial integrity in the rolling 24-hour window remains clean: two official settled coupons, both losses; 0 missing required returns, 0 duplicate returns, 0 mismatches, and 0 missing/mismatched bankroll balances. No winning production payout exists yet.

### Next scheduled checks

- Next scheduled automatic result sync is expected around `2026-12-22T05:00:46Z`; do not manually trigger it.
- The two pending MAIN matches are scheduled to kick off between 19:00Z and 20:00Z. Recheck using actual scheduled Cron after kickoffs; wait for finished statuses and independently verified results before expecting their coupons to reconcile.
- Because the fixture window begins after 19:00Z, a later result sync after each final whistle — not the 05:00Z morning sync — is the meaningful production settlement gate.

### Progress — do not overstate

**Stage 3 remains 90.0% (gate-based estimate).** Production has one run with 59 prediction settlements but no coupon settlement in the 10-run history; two coupon legs are future fixtures and are correctly pending. The 95% target is not yet demonstrated. It still requires a genuine production coupon settlement with correct ledger result, a real winning return sample, and authenticated Android E2E for Kupony/Historia/Bankroll/Statystyki/Tracker (plus owner isolation/rollback proof before cutover).

No production coupon, match, prediction, stake, bankroll or ledger record was manually changed.