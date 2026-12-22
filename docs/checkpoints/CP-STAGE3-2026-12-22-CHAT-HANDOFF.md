# MONEYBALL — Stage 3 canonical handoff

**Updated:** 2026-12-22 05:17 UTC (06:17 Europe/Brussels)  
**Repository:** `damianwalus3-jpg/moneyball-global`  
**Canonical branch:** `main`  
**Main SHA at handoff:** `317b1747210830adc69c5d49d677a05e019874f4`  
**Stage 3 progress:** **92.0%** — gate-based estimate, not a code-line metric. The all-discovered-fixtures daily scan integration is now merged, fully tested and deployed; the authenticated Android runtime scan remains open.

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
- Post-merge CI: `50977457912` — SUCCESS. Post-merge Cloudflare deploy: `50977457275` — SUCCESS. Main merge SHA: `b4002ddd9ab13ef3dd1a657a27831f153fe99140`.

**Boundary:** All settlement integration tests use isolated in-memory D1-compatible mocks. They do not prove an actual production D1 winning payout, production cross-owner isolation or an authenticated Android session.

## Current live production state (read-only verification at 2026-12-22 05:04 UTC)

- Production mode: `verified-import-parallel-cutover-pending`; `production_cutover=false`.
- Four D1 databases — main, predictions_a, predictions_b and odds — are all ready, each 17/17 migrations, no missing tables.
- Current coupon reconciliation readiness: 2 active MAIN coupons; both structurally complete; 2 have pending legs; 0 have lost legs; 0 have all legs terminal; 0 ready for reconciliation.
- Pending market selections: one `DOUBLE_CHANCE / 1X` and one `GOALS / BTTS_YES`.
- Both pending legs have blocker `NOT_YET_KICKED_OFF`; aggregate kickoff window is `2026-12-22T19:00:00Z` to `2026-12-22T20:00:00Z`. No match/team/coupon identifier is exposed in the public health endpoint.
- Rolling-24-hour finance integrity: 2 official settled coupons, both losses; 0 missing required returns, 0 duplicate returns, 0 payout amount mismatches, 0 stake-count mismatches, 0 bankroll-balance mismatches and 0 missing balances. No genuine winning production coupon/return sample is present.
- Latest Highlightly run at the 05:16 UTC production health read: scheduled `2026-12-22T05:15:26Z`, completed `05:15:31.950Z`, success; selected date `2026-12-17`, 110 events parsed, one fixture match, zero new verified results, zero provider errors. Durable cursor remains `status=none`.
- Latest automatic result-sync is still `2026-12-22T05:00:46Z` → `05:04:04.413Z`, partial: 219 due, 186 verified/reused, 0 predictions settled, 0 coupons settled. API-Football direct/shared cooldown and TheSportsDB 429 continue to limit source coverage; do not bypass provider quotas.
- The first authenticated Android scan of the new all-discovered-fixture path is still not performed by this session; it must verify live `fixture_coverage.discovered/analyzed/not_pre_match`, `daily_feed_*`, `persisted_*`, raw/eligible provider fixture counts, page completeness, fresh Belgian bookmaker quotes and coupon-generation report.
- No production coupon, result, prediction, stake, bankroll or ledger row was manually changed in this verification. No provider request budget was increased and no paid egress infrastructure was provisioned.

## Remaining gates — keep progress honest

1. **Authenticated Android daily scan E2E.** After reloading the app, run the daily scan and verify the newly merged all-discovered-fixtures union on the user's actual session/device: discovered vs analyzed counts, feed/persisted added and duplicate counts, strict Europe/senior-men scope, complete bookmaker odds pagination, fresh Belgian bookmaker quotes and the generated MAIN/MEGA report. No API key should be pasted into chat. Do not claim this gate from CI alone.
2. **Real production coupon settlement.** After the two fixtures kick off and finish, observe independently verified final results flowing through prediction settlement, coupon-leg snapshot settlement, coupon reconciliation, exactly one correct stake/return transaction and correct ordered bankroll balance. Do not mark the gate complete from mock tests.
3. **Real winning payout sample.** Observe an actual official production winning coupon with exactly one return matching stored odds/stake and finance rules. Do not manufacture a win or modify production money records.
4. **Authenticated Android finance E2E.** Verify Kupony, Historia, Bankroll, Statystyki and Tracker against the same production records in the signed-in app.
5. **Before cutover:** complete production owner-isolation verification, rollback export/restore proof, authenticated Android E2E and explicit cutover approval. Keep `production_cutover=false` until these are all complete.
6. API-Football continues to use direct/shared egress and has produced provider cooldowns; TheSportsDB has returned HTTP 429. Do not bypass provider limits, expose API keys, increase quotas or provision paid infrastructure without explicit budget approval.

## Next actions for continuation

- The next scheduled automatic result-sync is expected around `2026-12-22T05:30:46Z`; inspect its stored production summary and provider cooldown. Do not invoke production sync manually.
- The next scheduled Highlightly run is expected around `2026-12-22T05:45:26Z`. The two active coupon legs are scheduled to kick off between 19:00Z and 20:00Z; a kickoff is not a final result.
- Once the Android app has been reloaded, perform one authenticated scan and preserve the returned coverage/coupon report. Verify no previously persisted eligible fixture is missed or duplicated.
- After the two fixtures finish and independently verified results appear, inspect the real stored coupon/ledger chain via owner-authorized means and confirm finance integrity remains clean.
- Keep this checkpoint current after every verified gate. Do not increase progress merely because a PR was merged or tests passed; the 95% target still depends on real production settlement/payout and authenticated UI evidence.



## Addendum — all-discovered-fixtures scan integration (2026-12-22)

- Main `317b1747210830adc69c5d49d677a05e019874f4` and production deploy `50979112789` add earlier persisted/feed-discovered European senior men's fixtures to the daily scan input.
- Regression coverage covers source-union behavior, same-fixture dedupe, scope/ordered-team/kickoff matching, reserve/women/non-European exclusions, and preserved API-Football authority.
- CI `50979112730`: 86 files / 950 tests PASS; TypeScript, build, Cron handler, Wrangler dry-run and Workers build PASS.
- This closes the code/test/deploy gate and supports **Stage 3 = 92.0%**. The first signed-in Android scan is still required to prove the live data pipeline and counters.
- Latest production health confirms 4/4 D1s at 17/17, no missing tables, finance integrity counters clean, two current MAIN legs still `NOT_YET_KICKED_OFF` at 19:00–20:00Z, no settlement yet, and `production_cutover=false`.
