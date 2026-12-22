# MONEYBALL — Stage 3 canonical handoff

**Updated:** 2026-12-22 05:04 UTC (06:04 Europe/Brussels)  
**Repository:** `damianwalus3-jpg/moneyball-global`  
**Canonical branch:** `main`  
**Main SHA at handoff:** `3206c12bf28a034dad1f6d80e4230619bf75a82b`  
**Stage 3 progress:** **91.0%** — gate-based estimate, not a code-line metric. The PR #430 owner-scope case is only an isolated D1-compatible test; production owner isolation and rollback proof remain open.

## What changed in this handoff

This file supersedes the older `CP-STAGE3-2026-12-21-CHAT-HANDOFF.md` archive. The Highlightly 439-event pagination gate is complete; do not repeat it or describe it as outstanding. Continue from the current main SHA above and inspect live GitHub/production state before making another change.

## Merged and verified engineering work

### Production pagination and observability
- Highlightly durable cursor for the 439-event date was produced at offset 200, resumed by scheduled Cron at 200 → 400, then resumed at 400 and cleared after the last 39 records. The production cursor is currently `status=none`.
- PR #419 deployed the sanitized last-10 automatic result-sync history in `/api/d1/health`.
- PR #422 added aggregate-only earliest/latest kickoff timestamps for pending coupon matches. The production health endpoint currently reports a pending window of 2026-12-22 19:00–20:00 UTC (20:00–21:00 Europe/Brussels).
- The latest production browser scanner release `fdc250aab4077f17d7b73a8c847a69b01d59b2fc` has CI and Cloudflare deploy success. It paginates the API-Football league catalogue fully, caches only complete catalogue pages, keeps bounded stale complete-cache fallback, and falls back to FootyNomad on invalid/unavailable API-Football fixture payloads.
- The 05:00 UTC Cron result-sync is now confirmed complete (not stuck): scheduled `2026-12-22T05:00:46Z`, completed `05:04:04.413Z`, status `partial`; 219 due matches, 186 verified/reused results, 0 predictions settled, 0 coupons settled. Provider issues: API-Football shared `RATE_LIMIT` cooldown through `05:05:11Z`, TheSportsDB HTTP 429, and one unmapped ESPN competition label (Romania / Liga I).

### Settlement and finance correctness tests
- PR #415: D1-compatible in-memory integration harness calls production `processMatchResult` end-to-end for verified FT result → prediction → immutable coupon-leg selection → coupon → single stake/return → ordered bankroll balance. Also verifies fail-closed behavior on failed coupon-leg batch.
- PR #418: retry after an interrupted coupon-leg batch can complete settlement without duplicate stake/return rows.
- PR #427: expanded 1X2, Double Chance, BTTS and goal-line outcome matrix; explicit resolver tests for the active production selections `DOUBLE_CHANCE / 1X` and `GOALS / BTTS_YES`; full `processMatchResult` integration for both; verifies immutable coupon-leg selection still wins even when its linked prediction was later edited.
- PR #427 also covers multi-leg MEGA reconciliation: remain pending while one leg is unresolved; settle exactly once when all legs are terminal; one lost leg can settle the accumulator as lost while other legs are pending; void legs are removed from combined odds.
- Exact PR #427 CI: **86 test files passed / 942 tests passed**, with TypeScript, build, Cron bundle check, Wrangler dry-run and Workers build all successful.
- PR #430 adds a negative owner-scope settlement test: calling `reconcileD1Coupon` as `owner-2` against `owner-1`'s coupon returns `skipped`, does not run a D1 batch, and does not create stake/return or alter the ledger. Exact-head PR CI and Workers build succeeded; merge SHA `3206c12bf28a034dad1f6d80e4230619bf75a82b`. Post-merge CI/deploy were queued/running at checkpoint preparation; verify their final status before treating the main release as complete.
- Post-merge CI: `50977457912` — SUCCESS. Post-merge Cloudflare deploy: `50977457275` — SUCCESS. Main merge SHA: `b4002ddd9ab13ef3dd1a657a27831f153fe99140`.

**Boundary:** All settlement integration tests use isolated in-memory D1-compatible mocks. They do not prove an actual production D1 winning payout or an authenticated Android session.

## Current live production state (read-only verification at 2026-12-22 05:04 UTC)

- Production mode: `verified-import-parallel-cutover-pending`; `production_cutover=false`.
- Four D1 databases — main, predictions_a, predictions_b and odds — are all ready, each 17/17 migrations, no missing tables.
- Current coupon reconciliation readiness: 2 active MAIN coupons; both structurally complete; 2 have pending legs; 0 have lost legs; 0 have all legs terminal; 0 ready for reconciliation.
- Pending market selections: one `DOUBLE_CHANCE / 1X` and one `GOALS / BTTS_YES`.
- Both pending legs have blocker `NOT_YET_KICKED_OFF`; aggregate kickoff window is `2026-12-22T19:00:00Z` to `2026-12-22T20:00:00Z`. No match/team/coupon identifier is exposed in the public health endpoint.
- Rolling-24-hour finance integrity: 2 official settled coupons, both losses; 0 missing required returns, 0 duplicate returns, 0 payout amount mismatches, 0 stake-count mismatches, 0 bankroll-balance mismatches and 0 missing balances. No genuine winning production coupon/return sample is present.
- Latest Highlightly run: `2026-12-22T04:45:26Z` → `04:45:36.353Z`, success; 140 provider events parsed, 1 verified result saved, 0 provider errors. Durable cursor remains `status=none`.
- No production coupon, result, prediction, stake, bankroll or ledger row was manually changed in this verification. No provider request budget was increased and no paid egress infrastructure was provisioned.

## Remaining gates — keep progress honest

1. **Real production coupon settlement:** after the two fixtures kick off and finish, observe independently verified final results flowing through prediction settlement, coupon-leg snapshot settlement, coupon reconciliation, exactly one correct stake/return transaction and correct ordered bankroll balance. Do not mark the gate complete from the mock tests.
2. **Real winning payout sample:** observe an actual official production winning coupon with exactly one return matching stored odds/stake and finance rules. Do not manufacture a win or modify production money records.
3. **Authenticated Android E2E:** verify Kupony, Historia, Bankroll, Statystyki and Tracker against the same production records in the signed-in app.
4. **Before cutover:** complete owner-isolation and rollback proof, authenticated Android E2E and explicit cutover approval. Keep `production_cutover=false` until these are all complete.
5. API-Football continues to use direct/shared egress and has produced provider cooldowns; TheSportsDB has returned HTTP 429. Do not bypass provider limits, expose API keys, increase quotas or provision paid infrastructure without explicit budget approval.

## Next actions for continuation

- The next scheduled result-sync is expected around `2026-12-22T05:30:46Z`; inspect its stored production summary and provider cooldown. Do not invoke production sync manually.
- The two active coupon legs are not expected to become settleable until their 19:00–20:00 UTC kickoff window and actual full-time results. Check the real scheduled syncs after the matches; a kickoff is not a final result.
- Once a verified fixture result appears, inspect the real stored coupon/ledger chain via owner-authorized means and confirm finance integrity remains clean.
- Keep this checkpoint current after every verified gate. Do not increase progress merely because a PR was merged or tests passed; the 95% target still depends on real production settlement/payout and authenticated UI evidence.

