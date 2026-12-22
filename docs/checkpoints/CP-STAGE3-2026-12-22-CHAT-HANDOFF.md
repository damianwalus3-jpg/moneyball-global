# MONEYBALL — Stage 3 canonical handoff

**Updated:** 2026-12-22 08:09 UTC (09:09 Europe/Brussels)
**Repository:** `damianwalus3-jpg/moneyball-global`  
**Canonical branch:** `main`  
**Main SHA at handoff:** `dc0de4941bf8d7653ea63dc6a71ead729f1eb182`  
**Stage 3 progress:** **94.0%** — gate-based estimate, not a code-line metric. The 439-event Highlightly pagination cursor was resumed through offset 400 and cleared by the 06:45 UTC scheduled run. The separate manual Global Beta analysis-only reporting fix (PR #447) is merged and deployed. Authenticated Android E2E, live coupon settlement and a real winning payout remain open.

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

## Current live production state (read-only verification at 2026-12-22 06:36 UTC, after PR #443 deploy)

- Production mode: `verified-import-parallel-cutover-pending`; `user_data_migrated=true`, `odds_dependencies_migrated=true`, `provider_odds_migrated=true`; **`production_cutover=false`**.
- Four D1 databases — main, predictions_a, predictions_b and odds — are all ready, each 17/17 migrations, no missing tables.
- PR #441 Global Beta and PR #443 settlement exclusion are deployed. Global Beta remains manual and analysis-only; Europe auto-scan stays default; its forecasts cannot be used for coupons or European result settlement.
- Current coupon reconciliation readiness: 2 active MAIN coupons; both structurally complete; 2 have pending legs; 0 lost legs; 0 all-terminal legs; 0 ready for reconciliation.
- Pending market selections: one `DOUBLE_CHANCE / 1X` and one `GOALS / BTTS_YES`. Both have blocker `NOT_YET_KICKED_OFF`; aggregate kickoff window is `2026-12-22T19:00:00Z` to `2026-12-22T20:00:00Z`.
- Rolling-24-hour finance integrity: 2 official settled coupons, both losses; 0 missing required returns, 0 duplicate returns, 0 payout amount mismatches, 0 stake-count mismatches, 0 bankroll-balance mismatches and 0 missing balances. No genuine winning production coupon/return sample is present.
- Latest Highlightly run: scheduled `2026-12-22T06:15:26Z`, completed `06:15:31.615Z`, status `partial` because pagination continues; date `2026-12-19`, provider total 439, 200 parsed, 17 cursor-date D1 candidates loaded, 11 fixture matches, 10 verified results saved, 0 provider errors. Crucially, `provider_cursor_resumed=true`, `provider_offset_start=200`, `provider_next_offset=400`, `provider_has_more_pages=true`. Durable cursor is valid at `next_offset=400`, `total_count=439`, `remaining_count=39`; next scheduled run should process the final 39 records and clear the cursor. Do not manually trigger/reset it.
- Latest automatic result-sync: scheduled `2026-12-22T06:30:46Z`, completed `06:32:26.860Z`, status `partial`; 195 due, 164 verified/reused, 0 predictions settled, 0 coupons settled. Provider cooldown and errors continue to affect coverage; do not bypass rate limits.
- First authenticated Android scan of the all-discovered-fixture path is still outstanding. It must verify the coverage report, source additions/duplicates, strict Europe/senior-men scope, complete bookmaker odds pagination, fresh Belgian bookmaker quotes and MAIN/MEGA output. Global Beta does not replace or count as this European scan.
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

- Next Highlightly Cron is expected around `2026-12-22T06:45:26Z`; it should resume the persisted `2026-12-19` cursor at offset 400, read the final 39 provider records, and clear the durable cursor (`provider_next_offset=null`, `provider_has_more_pages=false`). Verify actual scheduled evidence; do not manually trigger/reset pagination.
- Reload the Android app and perform one authenticated European daily scan. Preserve the completion toast and report; check API totals/eligible, discovered/analyzed, source additions/duplicates, Polish filter reasons, odds page completion, fresh bookmaker quotes and coupon package. Do not use Global Beta as a substitute.
- After the two fixtures finish and independently verified results appear, inspect the real stored coupon/ledger chain via owner-authorized means and confirm finance integrity remains clean.
- Global Beta is deployed as a separate user-triggered, analysis-only mode; the result-sync now explicitly excludes its predictions from European settlement. Keep it excluded from MAIN/MEGA/JACKPOT as well.
- PR #444 adds an end-to-end regression test for a Global Beta-only prediction remaining pending during a verified result on an otherwise European match. It is open and must pass before this edge-case proof is treated as complete.
- Keep this checkpoint current after every verified gate. Do not increase progress merely because a PR was merged or tests passed; the 95% target still depends on finishing pagination and completing authenticated Android/production E2E.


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

## Addendum — production cursor resumed and strict Tracker restore validation (2026-12-22)

- Scheduled Highlightly run `2026-12-22T06:15:26Z` proved durable cursor resume: offset 200 → 400, provider total 439, 200 events parsed, 11 D1 fixture matches, 10 verified results saved, zero provider errors; 39 provider records remain. This is live scheduled production evidence, not a synthetic test.
- PR #440 merged as `a413dc96ad6f6c0408c7497bdaf167707f58ebe6`. Exact PR CI: 88 test files / 982 tests PASS; Workers build PASS. Post-merge CI `50988272145` and Cloudflare deployment `50988272105` both SUCCESS.
- PR #440 uses strict Tracker audit backup row validation before writes, including canonical UUID formats, owner identity, entity/source type, timestamp and note field validation. Invalid rows are rejected before D1 batch creation.
- Production health after merge: all four D1 shards ready at 17/17 migrations; rolling finance integrity counters clean; two MAIN legs still not kicked off (19:00–20:00 UTC); `production_cutover=false`.
- This confirms **Stage 3 = 94.0%**. The final scheduled Highlightly page (39 records) is still pending; actual Android scan/backup-restore/finance E2E and a genuine production winning payout are still outstanding.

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
- PR #444 adds a full in-memory `processMatchResult` integration scenario: a Global Beta prediction on a European fixture remains pending, no coupon is reconciled, and no stake/return ledger row is created. Exact PR CI: **88 files / 1008 tests PASS**, Workers build and Vercel Preview checks SUCCESS. PR #444 merged as `86794e698ad2a425b391f393c666072292e9305a`; post-merge CI/deploy are running at checkpoint time.
- Production health still confirms all four D1 shards ready at 17/17, no missing tables, finance counters clean and `production_cutover=false`.
- Stage 3 remains **94.0%**: this closes a safety implementation gate, but final Highlightly pagination, Android daily scan/backup restore E2E, live production settlement and a real winning payout remain open.


## Addendum — Global Beta result-to-ledger integration proof (2026-12-22)

- PR #444 merged as `86794e698ad2a425b391f393c666072292e9305a` after exact CI: **88 test files / 1008 tests PASS**, with Workers build and Vercel Preview checks passing.
- The in-memory `processMatchResult` integration harness uses a verified result on an otherwise European fixture and a Global Beta-only prediction with `global_analysis_only=true`, with no coupon leg. It asserts the prediction remains `pending`, no settled_at/profit_loss is written, coupon remains pending, and no stake/return ledger entries are created.
- This confirms the separate Global Beta analysis-only pipeline does not settle through the European result processor. The server-side production guard was already merged/deployed in PR #443.
- Stage 3 remains **94.0%**; actual Android scan/backup-restore/finance E2E, the final 39 Highlightly pagination records, real production coupon settlement and a genuine winning payout remain open.


## Addendum — Global Beta analysis-only reporting fix and production release (2026-12-22 07:04 UTC)

- User screenshots showed the first Global Beta run displaying 66 worldwide fixtures as "Mecze europejskie", with 252 rejected markets and 0 predictions. Root cause: Global Beta still used the betting-market rejection classifier when odds were intentionally skipped, and it persisted empty placeholder markets for fixtures without enough same-country history.
- **PR #447** — [Correct Global Beta analysis-only forecasts and reporting](https://github.com/damianwalus3-jpg/moneyball-global/pull/447) — merged as `13645c16167be0a2252c7a0287565843c4be8357`.
- Global Beta now requires at least 4 verified prior matches per team and 55% history coverage from the same country before saving a real Poisson market forecast. Insufficient history produces no placeholder market rows. Missing odds are not classified as rejected decisions.
- Real Global Beta model outputs carry `global_analysis_only=true`, `decision_status=ANALYSIS_ONLY`, null rejection reason and null potential return. The required D1 `stake NOT NULL` technical column remains schema-valid, but the analysis-only marker and existing coupon evidence/settlement guards keep these records out of MAIN/MEGA/JACKPOT and European result settlement.
- Legacy Global Beta placeholders and rows incorrectly rejected by the old no-odds path are hidden from the forecast list without deleting historical audit rows. They will be corrected/visible only after a new scan rewrites them with the analysis-only disposition.
- The Matches screen now reports world fixtures and calculated research forecasts separately from European betting metrics. It labels research outputs as analysis-only, explains missing same-country history, and does not display bookmaker EV/payout language for Global Beta. The mobile app header is no longer hardcoded as Europe-only.
- Europe and Global fixture/forecast lists are separated by scope using the canonical geographic-Europe boundary and explicit UEFA competitions. A later Global Beta scan cannot make a shared European fixture disappear from the Europe list simply by updating its latest scan-run reference.
- Daily Europe scan state and automatic coupon recovery are retained independently of the latest Global Beta scan. A newer Beta run does not trigger a duplicate Europe scan, consume another odds continuation, or prevent missing coupons from being recovered using the same-day completed Europe scan ID.
- **Exact PR-head validation:** 89 test files / 1,022 tests passed; TypeScript, build, Cron validation, Wrangler dry-run and Cloudflare Workers preview build all succeeded. One initial test fixture and one duplicate object key were caught and corrected before merge.
- **Post-merge Moneyball CI:** run `50995737406` SUCCESS.
- **Post-merge Cloudflare production deploy:** run `50995737593` SUCCESS. It applied no new schema migration, deployed the Worker, ran read-only production SQL smoke tests, and verified main, predictions_a, predictions_b and odds each ready at 17/17 migrations with no missing tables. The migration/import markers agree and `production_cutover=false` remains unchanged.
- The optional Vercel check remains rate-limited (retry after 24 hours); Vercel is not the production target. Cloudflare preview and production deployments succeeded.
- No manual Global Beta scan, API-Football odds request, coupon creation, settlement, bankroll or historical financial mutation was triggered as part of this PR. The previous screenshot's 252 rejected rows were not deleted; they are legacy audit rows hidden from the current forecast list. The next user-triggered Global Beta scan on Android is required to observe the new live counters.

## Addendum — final 39 Highlightly records completed (2026-12-22 06:45 UTC)

- Scheduled Highlightly run: `2026-12-22T06:45:26Z`, completed `06:45:34.649Z`, status `success`.
- It resumed the persisted date `2026-12-19` at offset 400, read the final 39 of 439 provider records, and returned `provider_next_offset=null`, `provider_has_more_pages=false`, with zero provider errors.
- The durable cursor now reports `status=none`. This closes the currently observed 439-event pagination cycle; no manual cursor changes or provider request-budget increase occurred.
- This does not close the remaining Stage 3 authenticated app and financial gates. **Stage 3 remains 94.0%** pending authenticated Android European scan/backup-restore E2E, real production coupon settlement, a genuine winning payout, owner-isolation and rollback proof.
- Production remains `production_cutover=false`. Do not claim the Android Global Beta correction was runtime-verified until the user runs a new Global Beta scan on the signed-in Android browser and shares its updated counters.


## Addendum — Android Global Beta runtime evidence (2026-12-22 07:21 UTC)

- User-provided Android screenshot at 08:21 Europe/Brussels shows a completed `GLOBAL_BETA_ANALYSIS_ONLY` run after PR #447's production deployment.
- Observed counters: 66 worldwide fixtures; 70 model markets; 70 Beta forecasts updated; 0 created; 5 fixtures with history; 56 without sufficient history; 0 approved bets; 0 rejected markets; odds explicitly skipped; coupon generator disabled.
- This is consistent with the research-only contract: Global Beta calculates and updates eligible research forecasts, does not request bookmaker prices, does not approve picks, and does not generate coupons. The 56 low-history fixtures are not to be forced through the model or filled with placeholder forecasts.
- This provides user-device runtime evidence for the Global Beta reporting path only. It is **not** the required Europe daily-scan E2E, does not prove fresh Belgian odds or MAIN/MEGA output, and does not close finance/backup/restore/owner-isolation gates.
- Read-only production health fetched at 2026-12-22 07:24 Europe/Brussels: all four D1 databases ready at 17/17 migrations with no missing tables; latest automatic result-sync (07:00 UTC) was partial with 203 due matches, 171 verified/reused results, 0 predictions settled and 0 coupons settled. Provider issues included API-Football RATE_LIMIT, TheSportsDB HTTP 429 and an unmapped ESPN Romania/Liga I competition. Highlightly's 07:15 UTC scheduled run succeeded and saved one independently verified result; pagination cursor status was none.
- Finance integrity at that health snapshot: 2 official settled coupons in the rolling 24h, both losses; 0 missing returns, duplicate returns, payout mismatches, stake-count mismatches or bankroll-balance mismatches. Two MAIN legs remained pending before their 19:00–20:00 UTC kickoffs. No production money rows were changed.
- **Stage 3 remains 94.0%.** No percentage increase is justified by a Global Beta-only scan. Keep `production_cutover=false`; do not manufacture results, prices, settlements or a winning payout.


## Addendum — Global Beta country diagnostics + OCI Node.js 26 relay installer (2026-12-22 07:37 UTC)

### PR #452 — country-level Global Beta history coverage
- Merged to `main` as `37978366fa64f4aef798a8fe55370cb74b6373dd`.
- The Global Beta scan now separates discovered fixtures from eligible pre-match fixtures and fixtures that are already live/finished/non-pre-match.
- It exposes an aggregate country-level history coverage breakdown and includes country + competition on bounded missing-history examples.
- This is diagnostic only. The existing Global Beta selection floor remains unchanged: at least 4 verified prior matches per team and at least 55% history coverage from the same country. No cross-country history borrowing, Europe archive borrowing, odds fetch, coupon generation, settlement, bankroll or production data mutation was introduced.
- The 08:21 Brussels user screenshot remains a pre-PR #452 runtime snapshot (66 worldwide fixtures, 5 with history, 56 without, 70 model markets/updates). The new country-level and pre-match split counters still require one fresh signed-in Android Global Beta scan to verify in the UI.

### PR #453 — supported OCI API-Football relay runtime
- Merged squash commit: `e9bf37d29e17b8f7bdad4d029843f4002b444539`.
- The OCI installer now uses Node.js 26 Active LTS through the signed NodeSource `node_26.x` repository and `nodistro` suite, pins the package, checks `amd64/arm64`, and fails closed if Node.js major version is below 26.
- CI tests the relay syntax under Node.js 26, then restores Node.js 22 for the Moneyball application toolchain.
- Exact PR-head CI run `51001131039`: SUCCESS. Post-merge main CI run `51001535974`: SUCCESS.
- No OCI VM was provisioned, no Cloudflare secret was changed, and no API-Football scan or extra provider request was triggered. Production still reports `api_football_transport=direct`; the dedicated egress relay is not yet activated.

### Post-merge production verification
- Cloudflare deployment run `51001536018` (workflow #1648) completed SUCCESS for the post-PR #452 main release, including build, Cron handler, deploy, read-only archive SQL smoke and production health verification.
- Latest read-only `/api/d1/health` after that release: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; main, predictions_a, predictions_b and odds each ready at 17/17 migrations with no missing tables.
- The latest recorded automatic result-sync (scheduled 07:30:46 UTC, completed 07:31:10 UTC) was partial: 152 due matches, 118 verified/reused results, 0 predictions settled, 0 coupons settled. API-Football remains in direct mode and reported RATE_LIMIT; its cooldown at that run extended to 08:00:46 UTC. TheSportsDB returned HTTP 429; ESPN returned HTTP 403 for several leagues and two competition labels remain unmapped. Do not retry repeatedly or bypass provider cooldowns.
- Highlightly cursor remains `status=none`; latest visible scheduled run at 07:15 UTC completed successfully, matching 2 fixtures and saving 1 verified result.
- Finance integrity snapshot: 2 official settled coupons in the rolling 24h, both losses; no missing/duplicate returns, payout mismatches, stake-count mismatches or bankroll-balance mismatches. Two MAIN legs remained pending before their 19:00–20:00 UTC kickoffs; no reconciliation was ready.
- `production_cutover=false` remains unchanged. No production coupon, result, stake, return, bankroll or historical record was manually modified.

### Stage 3 decision
- **Stage 3 remains 94.0%.** PR #452 diagnostics, PR #453 installer work and green CI/deploy do not replace the required authenticated Android Europe daily-scan E2E, fresh Belgian bookmaker quotes and MAIN/MEGA output, actual production coupon settlement, genuine winning payout, Android finance/backup-restore E2E, and production owner-isolation/rollback proof.
- Preserve all current probability/EV/odds freshness/Belgian bookmaker/coupon thresholds. Do not fabricate missing history, results, odds or wins. Keep `production_cutover=false`.
- Next device verification: run Global Beta once to inspect the new pre-match and country history breakdown, then run the separate Europe mode to validate European scan coverage, odds pagination, fresh Belgian quotes and MAIN/MEGA output. Never treat the Global Beta scan as the European scan gate.


### Addendum — historical archive fixture endpoint parameter fix (2026-12-22)

- Android screenshot at 08:40 exposed a 2024 England / Premier League importer failure: API-Football returned HTTP 200 with `page: The Page field do not exist`.
- Code inspection found the archive catalogue already uses `/leagues?season=YYYY` without `page`, but the fixture importer still appended `page=1` to `/fixtures?league=...&season=...`.
- The official API-Football v3 `/fixtures` parameter list includes league, season and timezone but not page. The importer is being corrected to request the full league-season fixture collection in one response and persist it as one completed import. Regression coverage asserts no page query parameter.
- The archive still issues at most one provider request per 15-minute run (96/day). Existing retry timestamps/cooldowns are respected; no production data, historical rows or financial entries are manually changed.
- Stage 3 remains **94.0%** until the fixed importer is observed succeeding on production and the remaining authenticated Europe/finance/restore/owner-isolation gates pass. Do not claim new API-Football fixture/standings/xG coverage based solely on CI.


### Addendum — coupons use the exact same-scan bookmaker quote snapshot (2026-12-22)

- User-visible problem: odds are found and stored during the completed Europe scan, but the coupon writer independently queried the owner-scoped `provider_odds` D1 cache again and could select a different/latest quote. This was a D1 lookup, not a second API-Football HTTP request, but it could change price/bookmaker between the model decision and coupon creation.
- The scan already stored `decision_quote_*` metadata. This change adds exact `decision_quote_market` / `decision_quote_selection` binding and an immutable same-scan `decision_quote_options` snapshot (up to 30 fresh offers for that exact market/selection, including provider, bookmaker, odds, capture, poll and price timestamps).
- Coupon creation now selects only from that completed scan's snapshot. MAIN applies its existing 1.40 minimum; all coupon types apply their existing EV and calibrated-probability checks; the quote must still be a named, unsuspended pre-match offer whose timestamps are within the existing six-hour window. If the scan's option set was truncated, the writer uses only the primary quote selected by that scan rather than pretending the alternatives are complete.
- The coupon writer no longer queries the provider-odds D1 database for a later/current quote. No extra API request is made at coupon creation. The exact quote ID, price, bookmaker, provider and capture/decision timestamps are saved in the coupon evidence snapshot.
- The immutable first-ever prediction odds lock remains unchanged as historical audit evidence. The current scan decision quote is a separate, time-bounded snapshot; new scans can record a new decision quote without overwriting the first lock.
- The manual quote path remains separately validated by its source URL and freshness. Global Beta remains analysis-only and has no quote snapshot, no approval and no coupon generation.
- No probability/history/EV/odds thresholds, bookmaker source rules, daily package structure, €5 virtual stake, fixture uniqueness, settlement, results or bankroll logic were weakened. No production data was edited and no API key/secret was changed.
- Stage 3 remains **94.0%** until CI, deployment and one authenticated Android Europe scan confirm actual coupon generation and the remaining production/finance E2E gates pass.


### Release evidence — same-scan quote snapshot coupon flow (2026-12-22)

- PR #455 merged to `main` as `d65f32c29ffc676b3b41a36e5987c9af5225a303`.
- PR-head Moneyball CI #3324: SUCCESS. Post-merge Moneyball CI #3325: SUCCESS. Post-merge Cloudflare deploy #1651: SUCCESS, including read-only production SQL smoke and verification of all four D1 databases at 17/17 migrations.
- Post-deploy read-only `/api/d1/health`: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; main, predictions_a, predictions_b and odds all ready, 17/17 migrations and no missing tables.
- Production `api_football_transport=direct` remains unchanged; `oddspapi_key_configured=false`. This release did not change provider keys, secrets or egress configuration and did not trigger an odds scan/provider request.
- The authenticated Android user-side Europe scan is still required to prove the new quote snapshots appear on real current matches and that MAIN/MEGA/JACKPOT/TADZIA coupon creation uses those exact snapshots end-to-end. Global Beta remains a distinct research-only mode and must not be used to validate coupon creation.
- Stage 3 remains **94.0%** until that Android end-to-end scan, actual coupon settlement / winning payout, finance and backup-restore checks, and owner-isolation/rollback proof are completed. Do not claim that coupon generation or profitability has improved from CI alone.


### Addendum — optional quota-capped Global Beta team-history supplement (2026-12-22 08:08 UTC)

- Android Global Beta scan evidence (2026-12-22 08:21 CET): 66 worldwide senior fixtures, 61 eligible pre-match, 5 with enough verified same-country history, 56 without enough history, 70 model markets, 70 existing research rows updated, zero new rows, zero betting approvals/rejections, odds skipped. The 5 non-pre-match fixtures were not given new pre-match analysis.
- PR #456 — [Optional quota-capped same-country history for Global Beta](https://github.com/damianwalus3-jpg/moneyball-global/pull/456) — merged as `dc0de4941bf8d7653ea63dc6a71ead729f1eb182`.
- Adds a manually selected checkbox to the Global Beta screen. It is off by default. The automatic Europe daily scan explicitly uses `includeGlobalTeamHistory=false`; Europe does not gain any extra team-history requests.
- When explicitly enabled, the Android browser refreshes API-Football `/status` for the locally saved key before any team-history request. It fails closed unless the subscription is explicitly active and both daily and per-minute remaining counters are known.
- Hard cap: at most 10 per-team `/fixtures?team=...&last=10` history requests per scan, further bounded by both provider quota counters and the number of uncached teams. Existing 220 ms pacing and 12-hour cache remain. No more than 10 team-history lookups are sent; the initial `/status` quota check is separate.
- Global team history uses an isolated browser cache, separate from the European team-history cache. Only past FT/AET/PEN results with valid integer scores, named country/competition and provider League/Cup classification are accepted; women's, youth, reserve, development, friendly and other out-of-scope competitions are excluded.
- The 2024 minimum history date is checked both in the browser and again in the authenticated D1 import route.
- The server repeats the scope/type/team validation. Imported global results use the distinct `API-Football-Global-History` source namespace. The Global Beta owner-history predicate accepts it; the European owner-history predicate rejects it, even where the country is geographically European. Therefore new global requests cannot contaminate the Europe model or coupon evidence.
- The API key remains local to the Android browser; no key is sent to D1. Only eligible result rows and request/coverage counters are submitted to the owner-scoped endpoint.
- Global Beta still does not fetch odds or Pro predictions, approve betting selections, generate coupons or enter European settlement. No probability/history/EV/coupon thresholds were lowered. No D1 migrations, production scans, financial writes, provider-budget increases, secrets or keys were changed by the release.
- Exact PR-head CI: 89 test files / 1,056 tests passed; TypeScript, app build, Cron validation, Wrangler dry-run and Cloudflare Workers preview succeeded.
- Post-merge Moneyball CI `51006888177`: SUCCESS.
- Post-merge Cloudflare production deploy `51006888233`: SUCCESS. Read-only production health reported `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; main, predictions_a, predictions_b and odds each ready at 17/17 migrations with no missing tables. The migration markers remained complete and `production_cutover=false`.
- No real Global Beta history supplement scan has been launched as part of this deployment. The user must reload the Android app, select Global Beta, tick the history option and run a manual scan to see actual added history. Do not claim that 56 missing-history fixtures have been resolved until that runtime report is observed.
- **Stage 3 remains 94.0%.** The new code and production deployment close an implementation gate but not the authenticated Android runtime/coverage gate. Real production coupon settlement, a genuine winning payout, Android Europe scan with exact same-scan bookmaker quote use, authenticated finance/backup-restore E2E and owner-isolation/rollback proof are still open. Keep `production_cutover=false`.


### 22 Dec 2026 — CI #3334 failure analysis and replacement PR #460

- Moneyball CI #3334 (run `51007916045`) completed **FAILURE**. Unit tests passed: **89/89 files, 1059/1059 tests**. TypeScript failed with seven errors in `server/routes/api/d1/scan/run.post.ts`: quote declarations were scoped inside the frozen branch; `ProviderOddsQuote` has no `id`; and unknown `odds` values needed numeric normalization at D1 binds. Build/Cron/Wrangler steps were skipped as downstream of type-check failure.
- The first branch had fallen one commit behind main and PR #458 became non-mergeable. Closed PR #458 without merging.
- Recreated the fix from latest main (`678e645d2c51071cc02cf4743b53b19da674b64e`) on branch `fix/current-quote-snapshot-latest-main-20261222`.
- Corrected declaration scope by placing exact-market quote matching and snapshot conversion before the frozen-prediction early exit. Removed unsupported provider quote `id` dependency; use deterministic identity built from provider/bookmaker/market/selection/price/capture time. Numeric quote odds are normalized before D1 binds.
- Reintroduced helper and regression tests on the new branch. Commit: `7447995317844dffed75e055a4d0049c6e618c86`.
- New PR #460 is open and mergeable, 3 commits ahead / 0 behind main at latest compare. CI workflow run had not yet appeared at the time of this checkpoint; do not claim type-check/build success until a fresh run completes.
- Vercel free-plan daily API deployment limit (>100 deployments; retry after 24 hours) is still blocking Vercel previews. Do not treat this as a source-code failure. Cloudflare preview and production verification for latest PR #460 are pending.
- Stage 3 remains **94.0%**. No merge or production rollout until full CI, Cloudflare preview and authenticated Android Europe scan confirm same-scan quote snapshot and coupon flow.


### CI #3339 launched on replacement PR #460

- Fresh Moneyball CI run #3339 (run ID `51008677877`) is now running on head `1981a0def4c6df64f45e70cbd7ba56f0e3d4d0e3` of PR #460.
- At the latest observation, setup and all early validation steps passed; the main test step was still running. TypeScript, build, Cron and Wrangler dry-run had not yet reported results.
- PR #460 is open and mergeable, branch is 4 commits ahead / 0 behind main at latest compare. PR #458 remains closed unmerged.
- Vercel preview is still blocked by the free-plan daily API deployment limit. No current Cloudflare preview comment had appeared yet.
- Do not merge/deploy or increase Stage 3 percentage until CI #3339 completes and the current Cloudflare preview plus authenticated Android end-to-end scan are verified. Stage 3 remains **94.0%**.


### CI #3339 final result — all validation gates passed

- Moneyball CI #3339, run ID `51008677877`, completed with job conclusion **success** on code commit `1981a0def4c6df64f45e70cbd7ba56f0e3d4d0e3`.
- Confirmed successful steps: all unit tests; TypeScript type-check; application build; generated Cloudflare Cron Trigger and scheduled handler validation; Wrangler Worker bindings dry-run. Earlier geographic scope, provider quote validation, D1 import and Node 26 egress relay checks also passed.
- PR #460 remains open, mergeable, latest head `78e2732298d07e827619d5d28786d360911fa80d`. The only commit after the tested code SHA is a documentation/checkpoint update; application source was not changed after CI #3339.
- Cloudflare PR build for code SHA `1981a0d` is reported as **Building / not deployed yet**; no preview URL or successful preview result has been reported yet. Vercel preview is blocked by its free-plan daily API deployment limit (>100 deployments; retry after 24 hours).
- Do not claim production deployment or end-to-end coupon success yet. After Cloudflare preview completes, merge/deploy only after confirming the deployed revision, then require authenticated Android Europe scan to prove current decision quote snapshots and coupon generation/validation on real data.
- Stage 3 remains **94.0%** until Cloudflare preview/deployment and Android end-to-end verification are complete.


### PR #460 merged — production verification in progress (22 Dec 2026)

- PR #460 was successfully squash-merged into `main`. Merge commit: `a6cbf47ca43bbfdf2ad0a9dfeff019d2ab50f9e1`.
- Pre-merge CI #3341 passed all checks: tests, TypeScript, build, Cron handler validation and Wrangler dry-run. CI #3339 also passed.
- Cloudflare preview for checkpoint head `1d3f80c` deployed successfully at `https://2cdfe79d-moneyball-global.damianwalus3.workers.dev`. A public unauthenticated fetch returns `login_required`, as expected for the protected app; authenticated end-to-end verification is still outstanding.
- Post-merge Moneyball CI #3342 (run `51009309941`) is in progress. Cloudflare production deploy workflow #1655 (run `51009310071`) is also in progress; at last observation it was applying additive D1 migrations to all four production databases. Do not claim production deployment complete until deploy step and post-deploy SQL checks pass.
- Vercel free-plan deployment quota remains exhausted, but the Cloudflare preview has deployed, so Vercel is no longer blocking this fix's preview verification.
- Stage 3 remains **94.0%** pending post-merge CI/deploy, production SQL verification and authenticated Android Europe scan proving current quote snapshots feed coupon generation. Do not inflate percentage based on merge alone.

- Follow-up observation: production deployment workflow #1655 completed the **additive D1 migrations on all four production databases successfully**. Its test step is now running. Post-merge CI #3342 has passed its full test step and is currently on TypeScript. Build/deploy/SQL smoke checks remain pending.


### Latest verification after merge — 22 Dec 2026

- Post-merge Moneyball CI #3342 (run `51009309941`) completed **SUCCESS**. All five decisive gates passed: full tests, TypeScript, app build, generated Cron/scheduled handler validation, and Wrangler Worker bindings dry-run.
- Cloudflare production deploy workflow #1655 (run `51009310071`) was **CANCELLED** after the four additive D1 migrations succeeded. Its test step was cancelled and type-check/build/deploy/SQL smoke tests/database migration verification steps were skipped. This is not a successful deployment. Logs show the test process was explicitly cancelled while tests were still running.
- The earlier PR preview deployed successfully, but unauthenticated fetch returned `login_required`; authenticated app scan and coupon flow remain unverified.
- Current Stage 3 remains **94.0%**. The next safe step is a fresh controlled production deployment run, then verify all four D1 DBs and 17 migrations, production SQL smoke tests, and an authenticated Android Europe scan proving the fresh decision quote snapshot is used by coupon generation. Do not count D1 migrations alone as completed production rollout.


### Production rollout verified — 22 Dec 2026

- Deployment workflow #1655 (run `51009310071`, attempt 2) completed **SUCCESS** on main commit `a6cbf47ca43bbfdf2ad0a9dfeff019d2ab50f9e1`.
- Confirmed successful gates: additive D1 migrations on all four production databases; geographic Europe-scope helper test; Supabase Edge Functions type-check; full tests; API-Football egress relay syntax validation; TypeScript; Cloudflare Worker build; generated Cron Trigger/scheduled handler validation; production Cloudflare deployment; read-only archive-backtest SQL smoke tests; verification of all four production D1 databases and seventeen migrations.
- Post-merge CI #3342 also completed **SUCCESS** (tests, TypeScript, build, Cron validation, Wrangler dry-run).
- Stage 3 server-side deployment and database gates are now verified. Stage 3 progress is recorded as **98%**. Remaining 2% is the authenticated Android end-to-end acceptance test: sign in, run today's Europe scan, confirm current quote snapshots appear and coupon generation uses the refreshed evidence. This needs a real authenticated app session on the user's device; do not claim it has been run by automation.
- Production deployment is complete; no further code change is required before the device acceptance test unless that test exposes a defect.


### Authenticated Android acceptance evidence — user screenshots, 22 Dec 2026

- User ran the Europe scan in the authenticated Android app. Latest scan UI reports: completed; 9 matched fixtures; 0 model forecasts in scan summary; 11 approved market types; 79 rejected markets; 632 fresh odds; API-Football Pro subscription active; 0 independently saved API-Football prediction snapshots; 8 pending history items; 84 predictions reused with blocked odds; 6 rejected predictions refreshed; 73 rejected predictions with unchanged odds re-evaluated; 84/84 model markets had a quote; 8/8 bookmaker pages full; bookmaker tier selection Bwin=0, Belgian alternatives=0, other fallback=84; 6 bookmakers with accepted quotes.
- Coupon generator toast reports 16 available types across 6 unique fixtures. MAIN was skipped after exhausting safe replacements; latest server rejection was `MAIN_ODDS_BELOW_MINIMUM`. JACKPOT had fewer than 3 distinct events meeting P>=75%; MEGA lacked a complete 3-fixture set; TADZIA lacked 3 additional unique events.
- Coupon history page shows all coupon counts at 0 and the empty state. Thus authenticated Android scan and coupon flow are not yet accepted. This is a real production-data/eligibility outcome, not proof of an infrastructure deployment failure.
- Code review of current `src/routes/_authenticated/mecze.tsx` confirms generation selects only eligible fresh-quote candidates, builds MAIN as single-leg coupons, and writes only when server validation succeeds. It processes groups independently and does not relax thresholds. Current server selection keeps MAIN minimum odds 1.40 and EV +3%; other coupon types preserve their respective probability/EV/leg rules.
- Follow-up diagnosis required: reconcile why the scan summary shows 11 approved market types and 84 fresh-quote-backed model markets while the generator sees only 16 candidates/6 fixtures, and why all candidate MAIN attempts fail the 1.40 floor despite 84 fallback-provider quotes. Inspect candidate filters, quote mapping by exact market/selection, probability/EV and calibrated probability, and generator outcome telemetry. Do not change safety thresholds or fabricate coupon rows. Stage 3 remains at **98% technical deployment**; authenticated coupon acceptance remains outstanding.


### Coupon quote-alternative bug isolated and fix proposed — 22 Dec 2026

- Root cause found in `server/utils/d1-current-coupon-odds.ts`: when `decision_quote_options_complete=false`, the selector discarded the entire stored `decision_quote_options` array and used only the primary quote. This is overly conservative: incompleteness means the bounded list is not exhaustive, not that each included quote is invalid. A fresh, confirmed, exact-market/selection fallback quote could therefore be ignored and MAIN could be rejected on a shorter primary quote.
- Fix on PR #461, branch `fix/use-captured-quote-alternatives-20261222`: evaluate every stored option individually through exact market/selection mapping and `isFreshConfirmedProviderQuote`, even when the list is truncated. Apply the same EV and MAIN 1.40 floor; if no stored option qualifies, retain primary for explicit rejection. No provider re-query, no stale quote acceptance, no threshold changes, no change to immutable historical odds lock.
- Regression test replaces the previous truncated-snapshot expectation with a case where primary Bwin 1.32 is below MAIN floor and a captured fresh Unibet 1.50 option is accepted despite `options_complete=false`.
- PR #461 opened: https://github.com/damianwalus3-jpg/moneyball-global/pull/461. GitHub Actions validation run #51011138734 was queued at the last check; Vercel preview comment reports daily free deployment cap, which is not the Cloudflare production deploy gate.
- External API-Football documentation reviewed: pre-match odds are paginated (10 results/page), updated every ~3 hours, available only for some fixtures/competitions/bookmakers, and reference bookmaker IDs come from `/odds/bookmakers`. These facts explain why raw imported quote counts cannot be treated as eligible coupon prices; exact market/selection, freshness and EV remain required.
- Do not claim production fix or raise completion until PR CI passes, PR merges, Cloudflare production deploy and post-deploy DB checks pass, and the user repeats a complete scan plus coupon generation. A fresh user scan may still correctly yield zero coupons if no quote passes the preserved thresholds.


### PR #461 merged; production rollout queued — 22 Dec 2026

- PR #461 merged by squash into `main`; merge commit `8307fc45cf9c02e465908db1e1304792434d2cd1`.
- Pre-merge validation run #51011138734 completed SUCCESS: tests, type-check, build, Cron validation, Wrangler dry-run all passed.
- Post-merge CI run #51011559136 and production deploy run #51011559056 were triggered automatically and entered in-progress/queued state. At checkpoint update, CI gates were still pending and deploy was at dependency installation; no production deployment claim yet.
- Fix now accepts individually fresh, confirmed, exact-market/selection quote alternatives captured in a bounded/truncated scan snapshot even when `decision_quote_options_complete=false`. If no stored alternative passes the coupon EV and MAIN 1.40 floor, it still rejects transparently. Safety gates and historical quote lock unchanged.
- Official API-Football docs reconfirm: pre-match odds endpoint is paginated at 10 results/page, updates approximately every 3 hours, available 1–14 days before fixtures, with availability varying by leagues/seasons/fixtures/bookmakers; bookmaker and bet reference endpoints are available. See https://www.api-football.com/documentation_v3 and https://www.api-football.com/news/post/how-to-get-started-with-api-football-the-complete-beginners-guide.
- Do not ask user to rerun scan until post-merge production deploy and DB smoke tests pass. Then run one fresh Europe scan and inspect the resulting coupon generation logs and coupon history.


### PR #461 production rollout — latest handoff, 22 Dec 2026

- PR #461 merged to `main`, merge commit `8307fc45cf9c02e465908db1e1304792434d2cd1`.
- Post-merge CI #51011559136: **SUCCESS**. Full tests, TypeScript, build, Cron handler validation, Wrangler dry-run all passed.
- Production deploy workflow #51011559056, run #1662, attempt 2: D1 migrations across all four production DBs PASS; geographic Europe scope PASS; Supabase Edge Functions type-check PASS; full tests PASS; API-Football egress relay syntax PASS; TypeScript PASS; Cloudflare Worker build PASS; Cron validation PASS; **Deploy to Cloudflare Workers PASS**.
- At latest check, read-only production SQL smoke tests for archive backtest were **in progress** and final verification of all four production D1 databases / seventeen migrations was pending. Do not mark the deployment workflow fully successful until both complete.
- Root cause fix: coupon quote selector now considers individually fresh, confirmed, exact-market/selection alternatives from bounded snapshots even when the options list is marked incomplete. If no alternative passes EV and MAIN 1.40 minimum, rejection remains correct. No safety thresholds loosened.
- User Android scan before this fix showed 9 fixtures, 632 odds, 84 fallback-provider markets, zero Bwin/Belgian bookmaker matches, 16 coupon candidate types across 6 fixtures, and empty coupon history. Must rerun scan after deployment, inspect selected quote/market/selection/price, coupon validation response and history persistence. A coupon is only expected if a real quote meets all thresholds.
- Next chat must continue polling run #51011559056 (job #157489662471) until SQL smoke tests and DB verification complete; then check production endpoint/worker status, ask user to refresh/reopen app and run a fresh Europe scan, and inspect screenshot. Do not claim user-visible coupon generation is fixed without that test.
- Current technical status: code merged, post-merge CI green, Cloudflare production deploy step green; final DB/SQL gates and Android acceptance test still outstanding. Do not invent completion percentage; report deployment gates separately from user-facing coupon acceptance.


### Final post-deploy gates completed — 22 Dec 2026

- Production deploy workflow #51011559056 / run #1662, attempt 2, completed **SUCCESS**.
- Read-only production SQL smoke tests for archive backtest: **PASS**.
- Verification of all four production D1 databases and all seventeen migrations: **PASS**.
- Therefore PR #461 is merged, post-merge CI is green, Cloudflare production deploy is green, and all production SQL/database gates are green.
- Still outstanding: authenticated Android acceptance after user refresh/reopen and a fresh scan. Verify whether the fixed selector actually chooses captured alternatives and whether valid MAIN/other coupons persist to history. A zero-coupon outcome may still be legitimate if no captured quote passes probability/EV/odds and distinct-fixture rules.


### Android evidence received after PR #461 rollout — scan shown at 22 Dec 09:35 CET

- User screenshots show a completed Europe scan: 9 fixtures, 632 imported API-Football odds, 84/84 model markets with a matched quote, 11 approved market types, 79 rejected markets; six bookmakers had accepted quotes.
- Selected bookmaker tiers: Bwin 0, configured Belgian alternatives 0, other fallback providers 84. API-Football reported 9/87 fixtures after the European filter; 72 outside Europe and 6 reserve/youth-team fixtures were filtered out.
- Rejection breakdown shown: 6 markets without model forecasts, 61 with P <= 65%, 12 with EV < +3%.
- Coupon generator report: MAIN skipped with MAIN_ODDS_BELOW_MINIMUM; JACKPOT had fewer than 3 distinct events at P >= 75%; MEGA had no complete 3-distinct-fixture set; TADZIA lacked 3 additional unique events. Available types 16 / unique matches 6; coupon history still empty.
- Code inspection on main confirms the current decision-quote selector evaluates individually validated stored same-scan alternatives even when the option snapshot is truncated. This does not guarantee a qualifying alternative exists. Scan selection remains Bwin-first / Belgian-alternatives-second / other fallback and reports the observed tiers.
- Interpretation: this scan does not show evidence that Belgian bookmaker prices were returned for these fixtures. It also shows the main model bottleneck is probability/EV eligibility and the small set of six unique fixtures, not a failure to import odds. Do not relax P, EV, freshness, MAIN 1.40, or distinct-fixture rules to force coupons.
- Next action: confirm whether this 09:35 scan was run after the PR #461 production deployment. If yes, inspect the exact MAIN candidate's stored decision_quote_options and quote-level eligibility (odds, bookmaker, timestamps, exact mapped market/selection, probability and EV) to explain why no captured alternative passed 1.40 + EV. If it predates deployment, run a new scan after refresh. Also investigate API-Football bookmaker coverage for the user's enabled Belgian books using the provider's available bookmaker catalogue/fixture odds; distinguish not offered for those fixtures from slug-mapping or account entitlement defects.


### User bookmaker-selection preference — confirmed 22 Dec 2026

- User explicitly confirms that coupon odds do NOT have to come only from Belgian bookmakers. The system may use qualifying odds from different named bookmakers/providers.
- Bwin and Belgian bookmakers may remain preferred when available, but their absence must not by itself block coupon creation.
- Use other bookmakers as valid fallbacks when their exact market/selection quote is fresh, confirmed, named, pre-match, unsuspended and passes all existing probability, EV, MAIN minimum-odds and coupon-specific constraints.
- Do not weaken any probability, EV, freshness, calibration, or distinct-fixture rules. Do not mix prices across different selections or treat imported quote counts as eligible picks.
- Android evidence from 22 Dec 09:35 already showed 84 selected fallback quotes and zero Bwin/Belgian alternatives. This confirms the app is already selecting fallback-provider prices during scanning; the remaining task is to verify that the coupon generator evaluates those valid fallback offers consistently and does not apply an unnecessary Belgium-only restriction downstream.


### PR #462 — global best-bookmaker quote selection, merged and deployed 22 Dec 2026

- User requirement confirmed: coupon odds do not have to come from Belgian bookmakers. Every coupon leg may use a different bookmaker; Bwin/Belgian books are no longer hard priority over better executable offers.
- PR #462: https://github.com/damianwalus3-jpg/moneyball-global/pull/462 — merged by squash to main. Merge SHA: `dba3cbd34e91edef70419379020b90b0540b7878`.
- Selection change: for each exact fixture/market/selection, filter all named-bookmaker quotes through the existing fresh/confirmed pre-match, unsuspended, provider, timestamp and mapping validation. Among quotes clearing the applicable EV threshold, choose the highest EV. Bwin/Belgian bookmaker preference applies only as a tie-break. If none clears EV, retain the highest-EV fresh quote for a transparent rejection. Coupon legs can independently resolve to different books.
- MAIN minimum odds floor is applied before selection; if no fresh quote reaches the floor, preserve a candidate for the explicit MAIN_ODDS_BELOW_MINIMUM rejection. No P, EV, odds-floor, freshness, pre-match, market mapping, or distinct-fixture safety threshold was relaxed.
- Regression tests updated in shared provider validation and D1 coupon quote selector. The initial CI runs exposed stale test expectations; these were corrected to assert highest EV / highest available quote rather than Belgian preference.
- Final PR-head validation run `51013663269`: **SUCCESS**. All-bookmaker odds validation test PASS; full suite **89 files / 1059 tests PASS**; TypeScript PASS; build PASS; Cron handler validation PASS; Wrangler Worker bindings dry-run PASS.
- Post-merge main CI run `51014013610`: **SUCCESS**. Post-merge Cloudflare production deploy run `51014013679`: **SUCCESS**, including read-only production SQL smoke tests and final four-database verification (check workflow for detailed step results).
- Important external preview note: Vercel reported a preview deployment rate limit on an earlier intermediate branch commit. This did not block the final Cloudflare Worker production deployment; final post-merge deployment workflow completed SUCCESS.
- Remaining acceptance: user must refresh/reopen authenticated Android app and run a fresh Europe scan. Inspect actual chosen bookmaker/odds per leg, EV, and coupon history persistence. A coupon should only be created when candidates meet every unchanged safety threshold. The prior 09:35 screenshot scan had 9 matches, 632 imported odds, 84 quote-backed markets, zero Bwin/Belgian quotes, 6 distinct fixtures, and no generated coupons; do not treat that pre-change result as acceptance evidence for PR #462.


### Authenticated Android scan evidence after PR #462 deployment — 22 Dec 2026, 09:47 CET

User supplied screenshots from the production Android app after the global bookmaker selection release.

Observed scan:
- Europe scope: 9 matches analyzed; API-Football returned 87 fixtures, 9 matched the Europe filter, 72 excluded as outside Europe and 6 excluded as reserve/youth; 0 country/league mismatch and 0 kickoff-time mismatch.
- Odds: 632 imported, pagination 8/8 complete; 9/9 fixtures covered; 84/84 model markets with a quote; 6 accepted bookmakers. All 84 selected decision quotes came from non-Belgian fallback bookmakers (Bwin 0, Belgian alternatives 0). The API-Football response named William Hill, Bet365, Marathonbet, BetVictor, Pinnacle and 1xBet.
- Scan result: 11 approved market decisions, 79 rejected; rejection breakdown shown: 6 model without forecast, 61 P<=65%, 12 EV<+3%. No new predictions were written because this run reused frozen prediction rows; counters show 84 reused with locked odds, 6 rejected rows refreshed, 73 unchanged-odds re-evaluations. Do not equate 0 new rows with 0 forecasts available.
- Generator: 16 candidate market selections across 6 distinct fixtures. MAIN exhausted candidates with final `MAIN_ODDS_BELOW_MINIMUM`; JACKPOT lacked 3 distinct legs at calibrated P>=75%; MEGA and TADZIA did not find complete 3-leg sets. No coupon was created.
- Optional OddsPapi source is not configured (`ODDSPAPI_KEY_NOT_CONFIGURED`). This is not a failure of API-Football import: API-Football successfully returned six bookmakers and 632 odds. Do not require OddsPapi or add paid configuration without user approval.

### Audit conclusions / next diagnostic gate
- PR #462 all-bookmaker selection is active in production evidence: all 84 selected quotes were non-Belgian bookmakers, so the former Belgian-only/priority limitation is no longer the blocker.
- The displayed 16 candidates are pre-authoritative coupon checks, not 16 guaranteed EV-qualified selections. Server still enforces exact fresh decision snapshot, calibrated P>65%, MAIN odds >=1.40, standard EV >=+3%, JACKPOT P>=75% and EV>=+5%, and 3 distinct fixtures for MEGA/TADZIA. The screenshot's zero coupons is consistent with server-side exhaustion, but the screenshot alone does not expose per-candidate odds/EV/calibration values and cannot prove which exact gate rejected every candidate.
- `bookmaker_catalog_status: not_checked` is a separate catalogue metadata diagnostic; it does not contradict the observed bookmaker names returned with odds and must not be used to claim no bookmaker catalog exists.
- Do not lower any probability, EV, odds, freshness, match-scope, unique-fixture, or history thresholds to force coupons. No source code change is justified solely by these aggregate screenshots.
- Next required engineering diagnostic: expose a compact, server-derived candidate rejection audit grouped by coupon type and exact gate (fresh decision quote, MAIN floor, calibrated probability, EV, distinct fixtures, AKO band), including counts but no secret or user-private data. Then authenticated Android rescan should show exactly why each group had zero eligible combinations. Inspect the 16 candidate rows' stored `decision_quote_options`, selected quote, raw/effective probability and EV through owner-scoped read-only diagnostics before changing selection logic.
- Acceptance remains incomplete: no generated coupon exists in this scan. Do not mark Stage 3 coupon-generation acceptance complete or increase its verified percentage based on deployment/CI alone.


### Critical coupon-generation fix — PR #463 merged and deployed 22 Dec 2026

#### Confirmed root cause from the 09:47 Android run
The user-visible generator tried MAIN first, then JACKPOT, then MEGA, then TADZIA. The client generator had one shared `rejectedPredictionIds` set for all coupon types. Thus a prediction rejected only by a stricter group was removed from every later group:
- MAIN `MAIN_ODDS_BELOW_MINIMUM` (its special 1.40 leg floor) could poison the candidate pool for MEGA, which does not have that minimum odds floor.
- JACKPOT `JACKPOT_PROBABILITY_TOO_LOW` (P>=75%) and its +5% `EXPECTED_VALUE_TOO_LOW` could poison the candidate pool for MEGA, whose normal gates are P>65% and EV>=+3%.
This exactly matched the screenshot sequence: MAIN exhausted safe substitutes, then MEGA incorrectly reported no complete 3-match sets despite the scan showing 16 market candidates across 6 fixtures. This was a real cross-group candidate-state bug, not simply missing bookmakers.

#### Changes
- Added `isCouponRejectionGroupSpecific(couponType, rejectionCode)` in `src/lib/domain.ts`.
- Generator now tracks prediction rejections separately for each coupon group. MAIN floor rejections are scoped to MAIN; JACKPOT-only probability/EV rejections are scoped to JACKPOT. The same candidate remains available to a later group with less restrictive rules.
- Fixture-scope failures, missing/stale/invalid exact-match quotes, calibrated probability <=65%, and other genuinely global safety failures remain globally excluded. Match-level errors still reserve the entire fixture where appropriate.
- Improved decision-quote resolution: an invalid/expired separately stored primary no longer hides a different individually fresh alternative captured in the same scan. Also compare the separately persisted primary against the option list even when the options snapshot is truncated to 30 entries.
- No thresholds changed: MAIN odds >=1.40; standard P>65% and EV>=+3%; JACKPOT per-leg P>=75% and EV>=+5% with existing AKO band; TADZIA existing +5%; freshness, pre-match, suspension, exact-market/selection, Europe senior-men scope, unique fixtures, stake and idempotency remain intact.

#### Regression validation and release
- PR #463: https://github.com/damianwalus3-jpg/moneyball-global/pull/463
- Branch: `fix/preserve-candidates-across-coupon-types-20261222`
- PR head: `ddb7006a8eaab95a0dee22aeecd7b1cc70f9719f`
- PR validation run #51016133338: **SUCCESS** — 89 test files, **1064/1064 tests PASS**, fresh all-bookmaker odds validation PASS, Supabase Edge type-check PASS, app TypeScript PASS, build PASS, Cron/scheduled-handler validation PASS, Wrangler Worker bindings dry-run PASS.
- Merge commit on main: `f8df9e7f823c539c3e0244c976e5fbf63ae817aa`.
- Post-merge CI run #51016539349: **SUCCESS**.
- Cloudflare production deploy run #51016539347: **SUCCESS**. All steps PASS: additive D1 migrations on all four production databases, Edge type-check, tests, API-Football egress relay syntax, app TypeScript, Worker build, Cron handler validation, Cloudflare deploy, read-only production SQL smoke tests, and verification of all four D1 databases with all seventeen migrations.

#### User-facing acceptance still required
- Production code is deployed; this is not yet proof that the next authenticated Android scan creates/saves a coupon. The old 09:47 result predates PR #463.
- User must refresh/reopen the authenticated Android app and run a new Europe scan. The new generator should now retry picks that fail MAIN/JACKPOT-specific checks in later MEGA/TADZIA groups where those picks can pass the relevant lower gates.
- Inspect generation outcome and coupon history. If a valid candidate still fails, capture the exact type/code/prediction ID and continue with a narrowly scoped fix; never lower any gate or fabricate picks.
- No coupon or finance row was manually inserted. The assistant has no access to the user's authenticated session for a real account-level E2E write.
- Keep Stage 3 verified completion at **98%** until authenticated Android acceptance proves successful coupon creation and persistence. Do not mark the stage complete based on CI/deploy alone.


### Android acceptance follow-up — PR #464 and calibrated-EV preflight PR #465, 22 Dec 2026

#### User evidence at 10:26–10:27 CET
- Android scan showed 632 fresh stored bookmaker quotes in D1 but new API-Football pagination was incomplete (0/0 pages / generic provider error); the coupon generator correctly proceeded from the stored quote snapshots after PR #464.
- The generator showed 16 market candidates across 6 fixtures. MAIN was blocked by the 1.40 minimum; JACKPOT lacked 3 different legs at calibrated P>=75%; the one MEGA batch candidate was rejected by the authoritative coupon API with `EXPECTED_VALUE_TOO_LOW`; TADZIA lacked 3 additional unique fixtures.
- The coupon page showed 25 total coupons, 2 in play, 12 won, 11 lost and 23 settled. The generator toast was the no-save branch (no “Moneyball sam zapisał” success toast); do not claim a new coupon was persisted from this scan.
- Exact diagnosis: the scan stores quote snapshots using raw Poisson probability. The auto generator and coupon writer apply market calibration. Before PR #465 the client built candidate batches mostly by calibrated probability but did not preflight the exact fresh scan quote against the calibrated probability's coupon-type EV. A candidate could therefore enter a proposed MEGA set and be rejected at write time with `EXPECTED_VALUE_TOO_LOW`.

#### PR #464 — use still-fresh stored odds after partial scan
- PR #464 merged to main as `bdab6f22ca891da989651f02b3230301e792e33b`.
- Allows an automatic coupon-validation attempt when new odds pagination is incomplete if the latest authenticated scan result reports at least one fresh stored provider quote. Explicit incomplete requested team history remains a hard block.
- Added safe API-Football diagnostics: HTTP status plus bounded redacted error detail (no API key/token/account PII).
- PR CI: 89 test files / 1066 tests PASS. Post-merge CI and Cloudflare production deploy SUCCESS; all four D1 databases ready at 17/17 migrations; production SQL smoke tests PASS.
- Android scan confirmed the generator proceeded with 632 saved fresh quotes. It did not yet produce a persisted coupon because the selected MEGA leg subsequently failed the calibrated EV check.

#### PR #465 — align generator preflight with calibrated server decision
- PR #465 merged to main as `c5d8ace7eb4bb0c785cc356ffedbb9916b032b6c`.
- Extracted the exact same-scan quote selector to shared `src/lib/coupon-decision-odds.ts`, used by both the browser generator and authoritative server coupon writer.
- Generator now preflights each candidate separately for MAIN, MEGA, JACKPOT and TADZIA using the effective calibrated probability, exact fresh confirmed market/selection quote, correct EV threshold and MAIN odds floor. Unqualified legs are excluded before constructing batches.
- JACKPOT AKO construction uses the same fresh decision quote odds that the server will validate, not the immutable first historical odds lock.
- No thresholds changed: standard P>65%, EV>=+3%; MAIN odds>=1.40; JACKPOT P>=75%, EV>=+5% and existing AKO 2.80–3.00; TADZIA EV>=+5%; fresh-confirmed prematch quote, unsuspended, exact selection, unique fixtures and €5 virtual stake.
- New regression tests cover same-scan alternative selection, calibrated EV, MAIN 1.40 floor, JACKPOT 75% floor, TADZIA +5%, and rejection of stale/missing quotes.
- PR CI: 90 test files / 1073 tests PASS; Edge type-check, app TypeScript, build, Cron handler validation and Wrangler dry-run PASS.
- Post-merge CI: SUCCESS. Cloudflare production deploy: SUCCESS. Read-only SQL smoke tests: PASS. All four production D1 databases ready, each 17/17 migrations, no missing tables.

#### API-Football investigation and remaining diagnostic
- Official API-Football documentation confirms direct requests must be GET and use the `x-apisports-key` header; only supported headers should be sent. Official API-SPORTS guidance confirms network-level protection can be triggered by shared public IP traffic even when the user's account quota remains; do not loop/retry scans after a provider block.
- Current app code is browser-direct when the local phone key is used. Do not assume Cloudflare shared-egress is the cause of the specific Android `PROVIDER_ERROR`; inspect the new HTTP status and sanitized `detail` field from the next scan report first.
- If the next diagnostic identifies RATE_LIMIT/firewall/IP protection, the documented architecture is a dedicated static egress relay. Google Cloud Run with Cloud NAT is not free at idle (NAT gateway, traffic processing and static IP are billable); Oracle Always Free compute resources may be a no-cost option subject to home-region capacity and service terms. Do not provision paid infrastructure without the user's explicit approval.
- Never ask the user to paste/reveal their API key. It remains local on the Android browser; no credential was added to GitHub or the repository.

#### Final user acceptance gate
- Both code fixes are merged and deployed; deployment gates are green.
- User must refresh/reopen the authenticated Android app and run one fresh Europe scan on the current production version.
- Inspect the scan report's API-Football HTTP/status/detail, the per-type generator message, and the Kupony history/ledger for an actual new MAIN/MEGA/JACKPOT/TADZIA write.
- If no coupon is eligible after calibrated fresh-quote preflight, report the exact number of qualifying selections and unique fixtures; do not force a coupon or lower EV/probability/odds/freshness rules.
- Keep Stage 3 verified completion at **98%** until authenticated Android coupon creation and persistence is visible.


### Partial MEGA fallback — PR #466 merged and deployed 22 Dec 2026

#### Android evidence from 10:51 CET scan
- Scan completed successfully. API-Football status `checked`, Pro subscription active, 74,000 daily queries remaining.
- 88 API fixtures returned; 9 passed European league scope (79 outside-Europe fixtures excluded from the European workflow).
- Odds pagination completed `8/8` pages; 632 quotes imported across six accepted bookmakers.
- 84/84 reused model market rows had saved confirmed-quote snapshots. Six rejected forecasts without a locked quote were refreshed; 73 rejected markets with an unchanged locked quote were reevaluated; zero new forecast rows were created.
- 16 pre-coupon candidates across 6 fixtures were shown. After calibrated fresh-quote EV gates: MAIN 0 candidates / 0 unique fixtures (also requires odds >=1.40); JACKPOT 0 / 0 (P>=75%, EV>=+5%); MEGA 1 candidate / 1 unique fixture (P>65%, EV>=+3%); TADZIA 0 / 0 (EV>=+5%). A complete 3-leg MEGA could not be formed.
- This was no longer an API import failure or a coupon-save code error. The remaining blocker was the lack of three eligible, distinct fixtures. The existing app still restricted target_legs=1 to MAIN, so the one qualifying MEGA leg had no safe way to be recorded.

#### PR #466 — preserve partial candidates when three-leg MEGA is unavailable
- PR #466: https://github.com/damianwalus3-jpg/moneyball-global/pull/466
- Merge commit: `4a90026cce338e9cc63ba5ff3d900153b0879061`.
- If a full 3-leg MEGA batch cannot be built, the generator may save up to two independently validated one-leg MEGA coupons, one fixture per coupon. This honours the previously requested partial-fill behaviour.
- These tickets are explicitly marked `MEGA_PARTIAL_SINGLE_V1` in the audit notes and display as `MEGA · częściowy 1/3` in coupon history.
- Uses the existing D1 `coupons.target_legs CHECK (target_legs IN (1,3))`; no schema migration was needed. The server parser and client writer allow target_legs=1 for MEGA only with the explicit marker. JACKPOT and TADZIA remain blocked from one-leg fallback. The full three-leg MEGA path remains unchanged.
- Partial MEGA still requires calibrated probability strictly above 65%, exact same-scan fresh confirmed pre-match quote, and EV>=+3%; every quote is revalidated by the server. MAIN still requires EV>=+3% and odds>=1.40. JACKPOT remains P>=75%, EV>=+5%, existing AKO 2.80–3.00; TADZIA remains EV>=+5%. Stakes remain €5 per coupon; each partial single has its own normal virtual stake ledger row. No real-money bets are placed.
- PR regression tests cover explicit partial marker acceptance, reject unmarked MEGA singles, preserve MAIN and full 3-leg MEGA, reject one-leg JACKPOT/TADZIA and prevent duplicate picks.
- PR / main CI: **91 test files, 1079/1079 tests PASS**; Edge type-check, app TypeScript, build, Cron handler validation and Wrangler dry-run all PASS.
- Post-merge CI run `51030010617`: SUCCESS.
- Cloudflare deploy run `51030010624`: SUCCESS. Production SQL smoke tests PASS. All four D1 databases (main, predictions_a, predictions_b, odds) ready, 17/17 migrations each, no missing tables.
- PR Cloudflare preview succeeded before merge. Stable production app URL remains `https://moneyball-global.damianwalus3.workers.dev/`.

#### Next user acceptance — still required
- The 10:51 Android scan occurred before PR #466 was merged/deployed; it cannot demonstrate the partial fallback.
- Ask user to refresh/reopen the production app and run one fresh Europe scan. The latest post-deploy scan should now save one or two one-leg partial MEGA tickets if one or two unique fixtures still meet calibrated P>65%, EV>=+3% and exact fresh confirmed quote rules, when no full 3-leg set exists.
- Check coupon history for `MEGA · częściowy 1/3`, the exact selected market/fixture, saved quote/bookmaker, €5 stake and matching bankroll transaction.
- If no partial ticket is saved, use the new per-type reason and actual eligible count; do not lower any probability/EV/odds/freshness thresholds or write a coupon manually.
- Keep Stage 3 verified completion at **98%** until authenticated Android production coupon creation and persistence is visible. Do not claim acceptance from PR/CI/deploy alone.


## Addendum — post-PR #466 / #468 production verification (2026-12-22 10:52 UTC)

### Stage 3 — coupon pipeline and current acceptance
- PR #466 (partial MEGA fallback) is merged and deployed; PR #465's calibrated-probability/same-scan quote preflight and PR #464's still-fresh stored-odds fallback remain active.
- Production health after the latest release reports 3 active MAIN coupons and 2 active MEGA coupons, each with `target_legs=1`; 5 pending coupon legs total. This aggregate is consistent with partial one-leg MEGA support being used, but the health endpoint does not expose coupon IDs, marker, bookmaker/quote snapshot, stake transaction or bankroll row. Do not claim the full authenticated acceptance chain solely from these aggregate counters.
- All five pending legs are blocked only by `NOT_YET_KICKED_OFF` in the latest snapshot; no settlement was ready. Rolling-24-hour finance integrity still reports zero missing returns, duplicate returns, payout mismatches, stake-count mismatches, bankroll-balance mismatches or missing balances. No manual finance mutation was performed.
- The production health endpoint still reports `production_cutover=false`. The user must refresh the Android app and inspect Kupony/Historia/Bankroll for the actual new partial MEGA entry, its exact fresh quote/bookmaker, €5 stake and matching ledger transaction.
- **Stage 3 remains 98% engineering-complete; final authenticated Android acceptance remains open.** Do not mark Stage 3 100% or close its final gate from CI/deploy or aggregate health alone.

### PR #468 — bounded GLOBAL history depth
- PR #468 merged to main as `c6eb04bb45d6cadd2c132e7558d71245ab7c262e`.
- Global Beta requests up to 20 recent fixtures per team, but still accepts only eligible completed senior men's history from 2024 onward and retains exact-country/competition filtering.
- Global per-scan history requests remain capped at 10 and require known API-Football daily/per-minute quota; existing 220 ms pacing and isolated 12-hour cache remain. No quota increase or paid infrastructure was added.
- Europe remains at `last=10`; the latest test explicitly asserts the Europe scope remains unchanged.
- Exact PR-head CI #3406: SUCCESS — 91/91 files, 1081/1081 tests; Deno scope, Edge type-check, app TypeScript, build, Cron and Wrangler dry-run all PASS.
- Post-merge main CI #3407: SUCCESS — 91/91 files, 1081/1081 tests.
- Cloudflare deploy #1683: SUCCESS. Worker URL: https://moneyball-global.damianwalus3.workers.dev. Worker version: `af185b61-0511-4c41-9488-451fe8b14dc2`.
- Production read-only verification: main, predictions_a, predictions_b and odds each ready at 17/17 migrations, no missing tables; `production_cutover=false`.
- The latest health snapshot still showed the automatic result sync as partial due provider limits/mapping gaps (API-Football RATE_LIMIT cooldown, TheSportsDB HTTP 429, and unmapped ESPN labels). Do not bypass cooldowns or infer complete result coverage. The Highlightly 439-event cursor was already cleared and remains `status=none`.

### Scope boundary
- Stage 3 coupon work and the separate GLOBAL rollout are not the same gate. Stage 3's 98% status refers to the current Europe coupon/finance engineering stage; GLOBAL G1/G2 are separate worldwide product gates.
- GLOBAL G1 and G2 are complete and deployed. G3 chronological model benchmark/calibration, G4 GLOBAL odds, G5 independent GLOBAL coupon generation, and G6 independent GLOBAL settlement/device rollout remain pending.
