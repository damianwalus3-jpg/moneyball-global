# MONEYBALL — Stage 3 canonical handoff

**Updated:** 2026-12-22 06:59 UTC (07:59 Europe/Brussels)  
**Repository:** `damianwalus3-jpg/moneyball-global`  
**Canonical branch:** `main`  
**Main SHA at handoff:** `300890bea4a1484e89b269031a7deb658c30674d`  
**Stage 3 progress:** **95.0%** — gate-based estimate, not a code-line metric. The complete scheduled Highlightly 439-event pagination has now finished in production: initial offset 0 → 200, resumed 200 → 400, resumed 400 → final 39 and durable cursor cleared. Strict Tracker restore validation, owner-scoped import checks, Global Beta analysis-only safeguards and their integration proof are merged/deployed. Authenticated Android E2E and real production coupon settlement/payout evidence remain open.

## What changed in this handoff

This file supersedes the older `CP-STAGE3-2026-12-21-CHAT-HANDOFF.md` archive. The Highlightly 439-event pagination gate is complete; do not repeat it or describe it as outstanding. Continue from the current main SHA above and inspect live GitHub/production state before making another change.

## Merged and verified engineering work

### Production pagination and observability
- The earlier 439-event pagination cycle completed once; a later scheduled date-selection pass created a fresh cursor for `2026-12-19`. Latest production evidence: the scheduled run resumed that new cursor at offset 200 → 400; 39 provider records remain, and the current durable cursor is `next_offset=400`. The next scheduled pass should finish and clear this cursor. Do not treat the earlier completed cycle as proof that the current cursor is already cleared.
- PR #419 deployed the sanitized last-10 automatic result-sync history in `/api/d1/health`.
- PR #422 added aggregate-only earliest/latest kickoff timestamps for pending coupon matches. The production health endpoint currently reports a pending window of 2026-12-22 19:00–20:00 UTC (20:00–21:00 Europe/Brussels).
- The latest production browser scanner release `fdc250aab4077f17d7b73a8c847a69b01d59b2fc` has CI and Cloudflare deploy success. It paginates the API-Football league catalogue fully, caches only complete catalogue pages, keeps bounded stale complete-cache fallback, and falls back to FootyNomad on invalid/unavailable API-Football fixture payloads.
- **Main commit `317b1747210830adc69c5d49d677a05e019874f4`** expands the daily scan input to include qualifying same-day fixtures discovered earlier in `moneyball_global_fixture_feed` and owner-scoped persisted `matches`, even when the current primary provider feed omits them. It keeps strict Europe + senior men + eligible domestic/UEFA scope, normalizes statuses, deduplicates by source ID and by exact country/competition + ordered teams + kickoff within four hours, and preserves existing API-Football match identity/metadata/odds when a supplemental FootyNomad row duplicates it. New stats expose discovered/analyzed/not-pre-match coverage and per-source added/duplicate counts.
- Exact CI for `317b174…`: `50979112730` SUCCESS, **86 test files / 950 tests passed**, with TypeScript, build, Cron handler, Wrangler dry-run and Workers checks all successful. Exact Cloudflare production deploy: `50979112789` SUCCESS (completed `2026-12-22T05:15:49Z`). This closes the code + regression gate for all-discovered-fixture daily scan input; it does **not** substitute for the first authenticated Android runtime scan after deployment.
- The 05:00 UTC Cron result-sync is now confirmed complete (not stuck): scheduled `2026-12-22T05:00:46Z`, completed `05:04:04.413Z`, status `partial`; 219 due matches, 186 verified/reused results, 0 predictions settled, 0 coupons settled. Provider issues: API-Football shared `RATE_LIMIT` cooldown through `05:05:11Z`, TheSportsDB HTTP 429, and one unmapped ESPN competition label (Romania / Liga I).

### Settlement and finance correctness tests
- PR #415: D1-compatible in-memory integration harness calls production `processMatchResult` end-to-end for verified FT result → prediction → immutable coupon-leg selection → coupon → single stake/return → ordered bankroll balance. Also verifies fail-closed behavior on failed coupon-leg batch.
- PR #418: retry after an interrupted coupon-leg batch can complete settlement without duplicate stake/return rows.
- PR #427: expanded 1X2, Double Chance, BTTS and goal-line outcome matrix; explicit resolver tests for the active production selections `DOUBLE_CHANCE / 1X` and `GOALS / BTTS_YES`; full `processMatchResult` integration for both; verifies immutable coupon-leg selection still wins even when its linked prediction was later edited.
- PR #427 also covers multi-leg MEGA reconciliation: remain pending while one leg is unresolved; settle exactly once when all legs are terminal; one lost leg can settle the accumulator as lost while other legs are pending; void legs are removed from combined odds.
- Exact PR #427 CI: **86 test files passed / 942 tests passed**, with TypeScript, build, Cron bundle check, Wrangler dry-run and Workers build all successful.
- PR #430 adds a negative owner-scope settlement test: calling `reconcileD1Coupon` as `owner-2` against `owner-1`'s coupon returns `skipped`, does not run a D1 batch, and does not create stake/return or alter the ledger. Exact-head PR CI and Workers build succeeded; merge SHA `3206c12bf28a034dad1f6d80e4230619bf75a82b`. Post-merge CI `50978464609` and Cloudflare deploy `50978464718` both succeeded. This remains an isolated D1-compatible test; production owner isolation and rollback restore are still open.
- PR #434 adds isolated orchestration tests for `buildBackup()`/`restoreBackup()`: all 10 operational tables are exported in order, Tracker audit is paged in batches of 500, restore follows FK dependency order, coupon/odds-referenced predictions are kept in main, Tracker audit is restored after table import, and invalid preflight causes zero import/restore calls. The raw `provider_odds` cache in the separate ODDS shard is deliberately excluded from the owner JSON backup; this backup must not be described as a complete four-database snapshot.
- PR #435 extracts the existing table-import normalizer into `normalizeD1ImportRow` and adds six tests: owner ID comes from authenticated session, foreign `owner_id` is rejected, unknown columns are dropped against live schema, shared/system Tracker categories are skipped, and missing ID/owner columns fail closed. Exact CI `50982475425`: **86 files / 959 tests PASS**; post-merge CI `50982906157` and Cloudflare deploy `50982906212` both SUCCESS. The helper is shared by the authenticated `/api/d1/table-data` import route and preserves the existing `INSERT OR IGNORE` behavior.
 - PR #436 adds user-facing daily scan coverage reporting to the Android `Mecze` screen: API-Football total vs eligible fixtures, all discovered vs actually analyzed pre-match, non-zero fixture filter reasons in Polish, and deduplicated additions from FootyNomad/D1 feed/persisted app rows. This is diagnostic only: no market, probability, odds freshness, EV or coupon-generation threshold was changed. The displayed discovered count comes from the final deduplicated scan fixture set; pre-match count comes from fixtures actually processed.
- Exact post-merge CI for PR #436: `50984303097` — SUCCESS, **86 test files / 959 tests passed**. Cloudflare deployment `50984303106` — SUCCESS. Deployed Worker version: `d9fda903-dcb7-4b76-8227-df86c70b8efa`. Main merge SHA: `ce57714ff4684ea3f4b0120c2621e84dbebaa789`.
- PR #438 merges a single Polish label helper for all API-Football fixture filter reason codes; the scan toast, reason counters and excluded-fixture samples now use the same Polish labels. It does not change fixture filtering or any analysis/odds/coupon thresholds. Exact CI: **87 files / 969 tests PASS**, Workers build PASS; post-merge CI `50986619093` and Cloudflare deploy `50986619025` both SUCCESS. Merge SHA: `a2f3ff0935226665a419e3304b3c43c982dfb2ed`.
- PR #440 hardens Tracker audit restore validation before any D1 batch is created: strict canonical UUIDs, valid entity type and source classes, authenticated `changed_by` equality, parseable timestamp, notes limited to string/500 chars, rejection of primitive/array rows and malformed payloads. Normalized values are passed to owner-scoped entity checks; writes remain `INSERT OR IGNORE`. Exact PR CI: **88 files / 982 tests PASS**, Workers build PASS. PR #440 merged as `a413dc96ad6f6c0408c7497bdaf167707f58ebe6`; post-merge CI `50988272145` and Cloudflare deploy `50988272105` both SUCCESS.
- Global Beta is deployed as an optional/manual analysis-only mode. It is not the automatic European scan and must remain excluded from MAIN/MEGA/JACKPOT eligibility and European result settlement.
- PR #441 introduces a separately selected manual `Global · Beta` mode for worldwide senior men's domestic leagues/cups and an explicit allowlist of continental senior club competitions. It uses only owner-verified same-country team history, separate model-version namespace and `global_analysis_only` marker; no bookmaker/odds/history-Pro requests, no automatic coupons or settlement eligibility. The normal automatic scan remains pinned to Europe and Europe remains the default selection. The Global Beta prediction is explicitly rejected by coupon evidence/eligibility checks even if a quote is later attached. Exact CI: **88 files / 997 tests PASS**; Cloudflare deploy `50989581454` SUCCESS; deployed Worker `0e6e7682-48ba-4580-bf40-abb2fd30fbed`. Main SHA: `349c50b9dda366861d2be10bb4a2f6fd56556924`.
- PR #443 hardens the European result-settlement boundary: `data_coverage` is loaded from owner-scoped predictions, and rows marked `global_analysis_only` are skipped before they are added to settlement outcomes or prediction IDs passed to coupon-leg lookup. This protects even the edge case where a Global Beta fixture is also a valid European fixture. Exact CI: **88 files / 1007 tests PASS**, Workers build PASS; post-merge CI `50991171232` and Cloudflare deploy `50991171230` both SUCCESS. Deployed Worker version: `bc82822a-fefd-4d1d-a7d7-6bf62cf9a8b5`. Main merge SHA: `07b2c4ca873310217ba0da73f0cd270188744ca7`.

**Boundary:** Settlement/backup/import integration tests use isolated in-memory D1-compatible mocks. They do not prove an actual production D1 winning payout, production cross-owner isolation, actual device backup/restore or an authenticated Android session.

## Current live production state (read-only verification at 2026-12-22 06:59 UTC, after PR #446 post-merge deploy)

- Production mode: `verified-import-parallel-cutover-pending`; `user_data_migrated=true`, `odds_dependencies_migrated=true`, `provider_odds_migrated=true`; **`production_cutover=false`**.
- Four D1 databases — main, predictions_a, predictions_b and odds — are all ready, each 17/17 migrations, no missing tables.
- PR #441 Global Beta and PR #443 settlement exclusion are deployed. Global Beta remains manual and analysis-only; Europe auto-scan stays default; its forecasts cannot be used for coupons or European result settlement.
- Current coupon reconciliation readiness: 2 active MAIN coupons; both structurally complete; 2 have pending legs; 0 lost legs; 0 all-terminal legs; 0 ready for reconciliation.
- Pending market selections: one `DOUBLE_CHANCE / 1X` and one `GOALS / BTTS_YES`. Both have blocker `NOT_YET_KICKED_OFF`; aggregate kickoff window is `2026-12-22T19:00:00Z` to `2026-12-22T20:00:00Z` (20:00–21:00 Europe/Brussels).
- Rolling-24-hour finance integrity: 2 official settled coupons, both losses; 0 missing required returns, 0 duplicate returns, 0 payout amount mismatches, 0 stake-count mismatches, 0 bankroll-balance mismatches and 0 missing balances. No genuine winning production coupon/return sample is present.
- **Highlightly pagination is complete.** The scheduled run at `2026-12-22T06:45:26Z` completed `06:45:34.649Z`, status `success`; date `2026-12-19`, provider total 439, resumed cursor offset 400, parsed the final 39 events, fetched one page, zero provider errors, and returned `provider_next_offset=null`, `provider_has_more_pages=false`. The current durable cursor is `status=none`. The earlier scheduled runs proved 0 → 200 and 200 → 400. This closes the durable 439-event pagination gate with live production evidence; no manual cron or cursor update was used.
- Latest automatic result-sync at this health check remains `2026-12-22T06:30:46Z` → `06:32:26.860Z`, status `partial`; 195 due, 164 verified/reused, 0 predictions settled, 0 coupons settled. Provider cooldowns and rate limiting remain a source-coverage issue; do not bypass rate limits. The next sync is scheduled separately.
- The first authenticated Android scan of the all-discovered-fixture path is still outstanding. It must verify the coverage report, source additions/duplicates, strict Europe/senior-men scope, complete bookmaker odds pagination, fresh Belgian bookmaker quotes and MAIN/MEGA output. Global Beta does not replace or count as this European scan.
- Production data was only read during these checks; no coupon, match result, prediction, stake, bankroll or ledger row was manually changed. No provider quota was raised and no paid infrastructure was provisioned.


## Remaining gates — keep progress honest

1. **Authenticated Android daily scan E2E.** After reloading the app, run the daily scan and verify the new coverage report on the actual device/account: API-Football total/eligible, all discovered vs analyzed pre-match, Polish filter reasons, FootyNomad/D1/persisted additions, no duplicate fixture IDs, strict Europe/senior-men scope, complete odds pagination, fresh Belgian bookmaker quotes and the generated MAIN/MEGA report. No API key should be pasted into chat. Do not claim this gate from CI alone.
2. **Real production coupon settlement.** After the two fixtures kick off and finish, observe independently verified FT results flowing through prediction settlement, immutable coupon-leg selection, coupon reconciliation, exactly one correct stake/return transaction and correct ordered bankroll balance. Do not mark the gate complete from mock tests or a kickoff alone.
3. **Real winning payout sample.** Observe an actual official production winning coupon with exactly one return matching stored odds/stake and finance rules. Do not manufacture a win or modify production money records.
4. **Authenticated Android finance + backup/restore E2E.** Verify Kupony, Historia, Bankroll, Statystyki and Tracker; create a JSON backup and restore it in a safe test account/environment, proving that only missing owner-scoped IDs are inserted, existing rows are not overwritten, and the Tracker audit is restored. The JSON backup excludes the separate raw `provider_odds` technical cache.
5. **Production owner-isolation and rollback proof:** verify cross-owner reads/writes are rejected using two authorized test accounts, prove restore/rollback in an isolated environment, and verify original production/Supabase source remains recoverable. The current mock test is not a production proof.
6. **Before cutover:** finish the above E2E, receive explicit cutover approval and keep `production_cutover=false` until then.
7. API-Football continues to use direct/shared egress and has produced provider cooldowns; TheSportsDB has returned HTTP 429. Do not bypass provider limits, expose API keys, increase quotas or provision paid infrastructure without explicit budget approval.

## Next actions for continuation

- The next automatic result-sync is expected around `2026-12-22T07:00:46Z`; inspect its stored production summary and provider cooldown. Do not invoke sync manually.
- The next Highlightly run is expected around `2026-12-22T07:15:26Z`; there is currently no durable cursor. Confirm it starts a new eligible date at offset 0 only if a new cursor is actually required.
- Reload the Android app and perform one authenticated European daily scan. Preserve the completion toast and report; check API totals/eligible, discovered/analyzed, source additions/duplicates, Polish filter reasons, odds page completion, fresh bookmaker quotes and coupon package. Do not use Global Beta as a substitute.
- After the two fixtures finish and independently verified results appear, inspect the real stored coupon/ledger chain via owner-authorized means and confirm finance integrity remains clean.
- Keep PR #447 open but unmerged until its exact TypeScript TS1117 error is fixed, all CI/Workers checks pass, and its intended scope is verified.
- Keep this checkpoint current after every verified gate. The Stage 3 target is 95.0%; production cutover remains blocked on authenticated Android E2E, real settlement/winning-payout evidence, owner-isolation/rollback proof and explicit approval.


## Addendum — all-discovered-fixtures scan integration (2026-12-22)

- Main `317b1747210830adc69c5d49d677a05e019874f4` and production deploy `50979112789` add earlier persisted/feed-discovered European senior men's fixtures to the daily scan input.
- Regression coverage covers source-union behavior, same-fixture dedupe, scope/ordered-team/kickoff matching, reserve/women/non-European exclusions, and preserved API-Football authority.
- CI `50979112730`: 86 files / 950 tests PASS; TypeScript, build, Cron handler, Wrangler dry-run and Workers build PASS.
- This closes the code/test/deploy gate and supports **Stage 3 = 92.0%**. The first signed-in Android scan is still required to prove the live data pipeline and counters.
- Latest production health confirms 4/4 D1s at 17/17, no missing tables, finance integrity counters clean, two current MAIN legs still `NOT_YET_KICKED_OFF` at 19:00–20:00Z, no settlement yet, and `production_cutover=false`.


## Addendum — backup/restore, owner-scoped import and scan coverage reporting (2026-12-22)

- PR #434 merged as `c9d163992a7824fcc009a0b2b1058d4f9536bb3e`: mock tests cover full JSON backup/restore orchestration, all 10 operational tables in FK order, Tracker audit pagination/restore, referenced prediction placement, and zero writes after invalid preflight.
- PR #435 merged as `cc5532cdb8217b3f0a0239acba9661ca289ad988`: `normalizeD1ImportRow` is shared by the authenticated import route; six tests prove session owner injection, foreign owner rejection, target-schema allowlisting and fail-closed behavior.
- PR #436 merged as `ce57714ff4684ea3f4b0120c2621e84dbebaa789`: the Android daily-scan completion message now shows API raw/eligible fixtures, deduplicated discovered/analyzed counts, Polish filter reasons and additional source additions.
- Exact post-merge CI #436 `50984303097`: 86 files / 959 tests PASS. Cloudflare deploy #436 `50984303106`: SUCCESS, Worker `d9fda903-dcb7-4b76-8227-df86c70b8efa`. Production health after deployment: all four D1s at 17/17, no missing tables, user data and provider odds migration markers complete, but `production_cutover=false`.
- These code/test/deploy gates support **Stage 3 = 93.0%**. Do not interpret them as an actual Android backup/restore, authenticated full scan, production cross-owner proof, live settlement or winning payout.

## Addendum — production cursor completed, Global Beta isolation and restore validation (2026-12-22)

- Scheduled Highlightly run `2026-12-22T06:15:26Z` proved durable cursor resume: offset 200 → 400, provider total 439, 200 events parsed, 11 D1 fixture matches, 10 verified results saved, zero provider errors; 39 provider records remain. This is live scheduled production evidence, not a synthetic test.
- PR #440 merged as `a413dc96ad6f6c0408c7497bdaf167707f58ebe6`. Exact PR CI: 88 test files / 982 tests PASS; Workers build PASS. Post-merge CI `50988272145` and Cloudflare deployment `50988272105` both SUCCESS.
- PR #440 uses strict Tracker audit backup row validation before writes, including canonical UUID formats, owner identity, entity/source type, timestamp and note field validation. Invalid rows are rejected before D1 batch creation.
- Production health after merge: all four D1 shards ready at 17/17 migrations; rolling finance integrity counters clean; two MAIN legs still not kicked off (19:00–20:00 UTC); `production_cutover=false`.
- The scheduled final-page run at `06:45:26Z` read the final 39/439 records from offset 400, returned `next_offset=null`, `has_more_pages=false`, and production cursor `status=none`. This confirms **Stage 3 = 95.0%**. Actual Android scan/backup-restore/finance E2E and a genuine production winning payout are still outstanding.

## Open follow-up — PR #447 Global Beta forecast/reporting correction

- PR #447 remains open and **not merged**. The latest head has 89 test files / 1022 tests passing, but the full CI fails in TypeScript at `server/routes/api/d1/scan/run.post.ts(1454,11)` with `TS1117: An object literal cannot have multiple properties with the same name`.
- Do not merge or deploy this PR until the exact compiler error is resolved and CI + Workers preview pass. It changes Global Beta analysis/reporting UI, model-history gates and European/Global scope separation; it is separate from the complete European pagination gate and does not change the 95.0% score until merged and verified.

## Addendum — Global Beta isolation (2026-12-22)

- PR #441 merged as `349c50b9dda366861d2be10bb4a2f6fd56556924`. Exact CI: 88 files / 997 tests PASS; deploy `50989581454` SUCCESS; Worker `0e6e7682-48ba-4580-bf40-abb2fd30fbed`.
- The new mode is explicitly selected by the user, and only the manual request carries `scanScope=global`; the automatic daily effect still invokes `scanScope=europe`.
- Global Beta skips odds/bookmaker and per-team Pro prediction requests, uses a separate `GLOBAL_BETA` model-version namespace, country-matched owner-verified history only, and marks predictions `global_analysis_only`.
- `hasSufficientPredictionEvidence` and `isEligibleCouponPrediction` reject this marker, so the mode cannot create eligible MAIN/MEGA/JACKPOT legs or settle a coupon.
- Production health after deploy confirms 4/4 D1s at 17/17, no missing tables, finance integrity counters clean and `production_cutover=false`.
- This separate Beta mode does not close the Europe Android E2E or any coupon/finance production gate and does not change Stage 3's 94.0% score.

## Addendum — Global Beta result-settlement isolation (2026-12-22)

- PR #443 merged as `07b2c4ca873310217ba0da73f0cd270188744ca7`. Exact CI: 88 files / 1007 tests PASS; Workers build PASS; post-merge CI `50991171232` and Cloudflare deploy `50991171230` both SUCCESS. Worker `bc82822a-fefd-4d1d-a7d7-6bf62cf9a8b5`.
- European result-sync now reads `data_coverage` in its owner-scoped prediction query and explicitly skips `global_analysis_only` rows before building settlement outcomes and coupon-linked prediction ID sets.
- PR #444 adds a full in-memory `processMatchResult` integration scenario: a Global Beta prediction on a European fixture remains pending, no coupon is reconciled, and no stake/return ledger row is created. Exact PR CI: **88 files / 1008 tests PASS**, Workers build and Vercel Preview checks SUCCESS. PR #444 merged as `86794e698ad2a425b391f393c666072292e9305a`; post-merge checks `Workers Builds`, `deploy` and `validate` all SUCCESS.
- Production health still confirms all four D1 shards ready at 17/17, no missing tables, finance counters clean and `production_cutover=false`.
- Stage 3 remains **94.0%**: this closes a safety implementation gate, but final Highlightly pagination, Android daily scan/backup restore E2E, live production settlement and a real winning payout remain open.


## Addendum — Global Beta result-to-ledger integration proof (2026-12-22)

- PR #444 merged as `86794e698ad2a425b391f393c666072292e9305a` after exact CI: **88 test files / 1008 tests PASS**, with Workers build and Vercel Preview checks passing.
- The in-memory `processMatchResult` integration harness uses a verified result on an otherwise European fixture and a Global Beta-only prediction with `global_analysis_only=true`, with no coupon leg. It asserts the prediction remains `pending`, no settled_at/profit_loss is written, coupon remains pending, and no stake/return ledger entries are created.
- This confirms the separate Global Beta analysis-only pipeline does not settle through the European result processor. The server-side production guard was already merged/deployed in PR #443.
- Stage 3 remains **94.0%**; actual Android scan/backup-restore/finance E2E, the final 39 Highlightly pagination records, real production coupon settlement and a genuine winning payout remain open.

## Addendum — final Highlightly page completed (2026-12-22)

- Scheduled production Cron `2026-12-22T06:45:26Z` completed at `06:45:34.649Z`, status `success`, `provider_cursor_resumed=true`, `provider_offset_start=400`, `provider_matches_available=439`, `provider_events_parsed_for_date=39`, `provider_pages_fetched=1`, `provider_next_offset=null`, `provider_has_more_pages=false`, `provider_errors_count=0`.
- `/api/d1/health` now returns durable cursor `status=none`. Prior scheduled runs proved 0 → 200 and resumed 200 → 400. All 439 provider events have been processed across three genuine scheduled runs.
- PR #446 canonical checkpoint doc merge `300890bea4a1484e89b269031a7deb658c30674d` has post-merge Moneyball CI `50993509100` SUCCESS and Cloudflare deploy `50993508987` SUCCESS.
- Global Beta `processMatchResult` integration PR #444 has all post-merge checks SUCCESS; its pre-merge suite passed 88 test files / 1008 tests.
- Main remains healthy: four D1 shards 17/17, no missing tables; finance integrity counters 0 mismatch/duplicate/missing; two future MAIN legs still correctly pending; `production_cutover=false`.
- This closes the final 439-event pagination gate and supports **Stage 3 = 95.0%**. The remaining work is real Android E2E/backup-restore, real production coupon settlement plus a genuine winning payout sample, and final owner-isolation/rollback/cutover proof.
