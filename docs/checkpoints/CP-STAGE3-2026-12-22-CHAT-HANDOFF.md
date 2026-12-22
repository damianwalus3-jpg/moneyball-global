# MONEYBALL — Stage 3 canonical handoff

**Updated:** 2026-12-22 05:50 UTC (06:50 Europe/Brussels)  
**Repository:** `damianwalus3-jpg/moneyball-global`  
**Canonical branch:** `main`  
**Main SHA at handoff:** `ce57714ff4684ea3f4b0120c2621e84dbebaa789`  
**Stage 3 progress:** **93.0%** — gate-based estimate, not a code-line metric. All-discovered-fixture input, scan-coverage reporting, backup/restore orchestration tests and owner-scoped import validation are merged and deployed; authenticated Android runtime tests and real settlement/payout evidence remain open.

## What changed in this handoff

This file supersedes the older `CP-STAGE3-2026-12-21-CHAT-HANDOFF.md` archive. The Highlightly 439-event pagination gate is complete; do not repeat it or describe it as outstanding. Continue from the current main SHA above and inspect live GitHub/production state before making another change.

## Merged and verified engineering work

### Production pagination and observability
- Highlightly durable cursor for the 439-event date was produced at offset 200, resumed by scheduled Cron at 200 → 400, then resumed at 400 and cleared after the last 39 records. The production cursor is currently `status=none`.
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
- Post-merge CI: `50977457912` — SUCCESS. Post-merge Cloudflare deploy: `50977457275` — SUCCESS. Main merge SHA: `b4002ddd9ab13ef3dd1a657a27831f153fe99140`.

**Boundary:** Settlement/backup/import integration tests use isolated in-memory D1-compatible mocks. They do not prove an actual production D1 winning payout, production cross-owner isolation, actual device backup/restore or an authenticated Android session.

## Current live production state (read-only verification at 2026-12-22 05:49 UTC, post-PR #436 deploy)

- Production mode: `verified-import-parallel-cutover-pending`; `user_data_migrated=true`, `odds_dependencies_migrated=true`, `provider_odds_migrated=true`; **`production_cutover=false`**. D1 is ready, but the explicit app cutover has not happened.
- Four D1 databases — main, predictions_a, predictions_b and odds — are all ready, each 17/17 migrations, no missing tables.
- Current coupon reconciliation readiness: 2 active MAIN coupons; both structurally complete; 2 have pending legs; 0 lost legs; 0 all-terminal legs; 0 ready for reconciliation.
- Pending market selections: one `DOUBLE_CHANCE / 1X` and one `GOALS / BTTS_YES`. Both have blocker `NOT_YET_KICKED_OFF`; aggregate kickoff window is `2026-12-22T19:00:00Z` to `2026-12-22T20:00:00Z`. No match/team/coupon identifier is exposed in the public health endpoint.
- Rolling-24-hour finance integrity: 2 official settled coupons, both losses; 0 missing required returns, 0 duplicate returns, 0 payout amount mismatches, 0 stake-count mismatches, 0 bankroll-balance mismatches and 0 missing balances. No genuine winning production coupon/return sample is present.
- Latest Highlightly run: scheduled `2026-12-22T05:45:26Z`, completed `05:45:38.354Z`, status `partial` because pagination continues; date `2026-12-19`, provider total 439, 200 parsed, 12 fixture matches, 11 verified results saved, 0 provider errors. Durable cursor is valid at `next_offset=200`, `total_count=439`, `remaining_count=239`; the next scheduled run should resume from offset 200. Do not manually trigger or reset it.
- Latest automatic result-sync: scheduled `2026-12-22T05:30:46Z`, completed `05:31:35.782Z`, status `partial`; 108 due, 75 verified/reused, 0 predictions settled, 0 coupons settled. API-Football shared cooldown, two unmapped ESPN competition labels and TheSportsDB HTTP 429 affected source coverage. Do not bypass provider quotas.
- First authenticated Android scan of the new all-discovered-fixture path is still outstanding. It must verify `fixture_coverage.discovered/analyzed/not_pre_match`, `daily_feed_*`, `persisted_*`, API-Football raw/eligible counts and Polish filter reasons, complete odds pagination, fresh Belgian bookmaker quotes and the MAIN/MEGA coupon report.
- Production data was only read during these checks; no coupon, match result, prediction, stake, bankroll or ledger row was manually altered. No request quota was raised and no paid infrastructure was provisioned.

## Remaining gates — keep progress honest

1. **Authenticated Android daily scan E2E.** After reloading the app, run the daily scan and verify the new coverage report on the actual device/account: API-Football total/eligible, all discovered vs analyzed pre-match, Polish filter reasons, FootyNomad/D1/persisted additions, no duplicate fixture IDs, strict Europe/senior-men scope, complete odds pagination, fresh Belgian bookmaker quotes and the generated MAIN/MEGA report. No API key should be pasted into chat. Do not claim this gate from CI alone.
2. **Real production coupon settlement.** After the two fixtures kick off and finish, observe independently verified FT results flowing through prediction settlement, immutable coupon-leg selection, coupon reconciliation, exactly one correct stake/return transaction and correct ordered bankroll balance. Do not mark the gate complete from mock tests or a kickoff alone.
3. **Real winning payout sample.** Observe an actual official production winning coupon with exactly one return matching stored odds/stake and finance rules. Do not manufacture a win or modify production money records.
4. **Authenticated Android finance + backup/restore E2E.** Verify Kupony, Historia, Bankroll, Statystyki and Tracker; create a JSON backup and restore it in a safe test account/environment, proving that only missing owner-scoped IDs are inserted, existing rows are not overwritten, and the Tracker audit is restored. The JSON backup excludes the separate raw `provider_odds` technical cache.
5. **Production owner-isolation and rollback proof:** verify cross-owner reads/writes are rejected using two authorized test accounts, prove restore/rollback in an isolated environment, and verify original production/Supabase source remains recoverable. The current mock test is not a production proof.
6. **Before cutover:** finish the above E2E, receive explicit cutover approval and keep `production_cutover=false` until then.
7. API-Football continues to use direct/shared egress and has produced provider cooldowns; TheSportsDB has returned HTTP 429. Do not bypass provider limits, expose API keys, increase quotas or provision paid infrastructure without explicit budget approval.

## Next actions for continuation

- Next automatic result-sync is scheduled around `2026-12-22T06:00:46Z`; inspect its saved production summary, provider cooldowns and whether any final results make the two coupons settleable. Do not invoke the sync manually.
- Next Highlightly Cron is scheduled around `2026-12-22T06:15:26Z`; it must resume the persisted `2026-12-19` cursor at offset 200. Verify that the actual scheduled run reports `provider_cursor_resumed=true`, `provider_offset_start=200`, then later offset 400 clears the cursor after the last 39 records. Do not manually trigger/reset pagination.
- Reload the Android app and perform one authenticated daily scan. Preserve the completion toast and report; check API totals/eligible, discovered/analyzed, source additions/duplicates, filter reasons, odds page completion, fresh bookmaker quotes and coupon package.
- After the two fixtures finish and independently verified results appear, inspect the real stored coupon/ledger chain via owner-authorized means and confirm finance integrity remains clean.
- Keep this checkpoint current after every verified gate. Do not increase progress merely because a PR was merged or tests passed; the last 2% after this point still depend primarily on live production settlement/payout and authenticated Android proof.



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
