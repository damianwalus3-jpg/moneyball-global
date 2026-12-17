# MONEYBALL — full application audit and result-sync diagnostics

Date: 2026-12-17 (Europe/Brussels)

## Baseline reviewed

- Canonical repository: `damianwalus3-jpg/moneyball-global`
- Baseline branch: `main`
- Baseline commit: `29478de587f18c192262f496750b3503a2ac707c`
- Production app: `https://moneyball-global.damianwalus3.workers.dev/`
- Production deployment of the baseline: Cloudflare workflow `50175551933`, SUCCESS.
- Baseline CI: workflow `50175552041`, SUCCESS; 49 test files / 374 tests, TypeScript, production build, Cron bundle check and Wrangler dry-run passed.
- Deployed Worker version: `4bba28d5-2e52-474f-9600-653b25a0033a`.

## D1 production state

- Four production D1 databases were reported ready by the baseline deployment: `main`, `predictions_a`, `predictions_b`, `odds`.
- Each reported 9/9 migrations and `missing_tables=[]`.
- Provider-odds archive import: **219,022 / 219,022 rows (100%)**, with source-ID group verification and zero foreign-key violations.
- Active authenticated application routes use the D1 query/API layer. Legacy Supabase helpers and unmounted compatibility components remain in the repository; do not treat their presence alone as proof that an active route uses Supabase.
- Crucial migration flags remain **`production_cutover=false` and `user_data_migrated=false`**. Supabase must stay intact as a rollback/source until the remaining owner data, auth, active-route, Android E2E and rollback gates pass.

## Completed work already on baseline — do not repeat

- Predictions UI/CRUD and owner-scoped D1 endpoints merged and deployed.
- Settings, JSON/CSV backup and restore moved to D1.
- Coupon history, coupon writes, selected-pick and finance summaries use D1.
- Automatic MAIN/MEGA/JACKPOT virtual coupon generation is merged, retry-safe and idempotent.
- Coupon selection type labels are merged; saved legs retain market/pick fallbacks and the UI has a visible `Wybrany typ` block.
- D1 backup/restore preserves full live D1 row schemas and prediction-shard placement. User JSON backup intentionally excludes the raw technical `provider_odds` cache from the separate ODDS database.
- Provider-odds archive is fully imported; do not restart its import or delete source rows.

## Work on this branch

Branch: `fix/results-sync-diagnostics-20261217`

This branch adds diagnostics for the automatic dual-source results flow. It does **not** weaken the settlement gate and does not change any existing result, prediction, coupon or bankroll row.

1. `server/utils/d1-results-public-feeds.ts`
   - Adds `checkPublicResultConfirmation`, which returns a reason when FootyNomad and ESPN do not confirm a result.
   - Reasons distinguish missing/ambiguous match in either source, status mismatch, non-final status, missing scores and conflicting scores.
   - Keeps `confirmPublicResult` as a backwards-compatible wrapper with the same strict behavior.

2. `server/utils/d1-automatic-results-sync.ts`
   - Records FootyNomad fixture candidates, ESPN leagues queried, ESPN fixtures received, unmapped competitions, ambiguous D1 match candidates, checked matches and per-reason non-confirmation counts.
   - These values are returned in the existing result-sync summary JSON; no D1 schema migration is required.
   - Settlement still occurs only after one exact fixture match in both sources, compatible terminal status, and identical score (or identical void status).

3. `src/lib/d1-api.ts` and `src/routes/_authenticated/wyniki.tsx`
   - Expose and show the diagnostics on the Results page after a manual refresh.
   - Users can see whether the source has no matching event, whether a league lacks ESPN mapping, or whether the two results disagree.

4. `README.md` and `AGENTS.md`
   - Correct the old Supabase-first architecture text. D1 is the active application path; Supabase is retained for staged migration and rollback.
   - Correct the fixture scope documentation: eligible senior men's European domestic leagues/cups and eligible UEFA competitions are included; women's/youth/reserve/development scope remains excluded.
   - Document the migration boundary and backup scope.

## Moneyball invariants — unchanged

- Probability strictly **greater than 65%**.
- EV at least **+3%**.
- Fixed **€5 virtual stake**.
- MAIN: one selection; MEGA: three distinct matches.
- JACKPOT: variable 1–20 legs, with AKO target 2.80–3.00. The D1 `target_legs=3` value is a legacy schema marker; do not change it to variable values without a deliberate migration.
- Fresh, confirmed pre-match odds from a named bookmaker; first confirmed quote is immutable.
- No real-money bets. Never loosen evidence, odds freshness or independent-source result agreement to manufacture activity.
- Provider responsibilities remain separate: API-Football for its existing fixtures/history/odds tasks; FootyNomad and ESPN for independent result confirmation.

## Current limitations and remaining gates

1. Run CI for this branch. Confirm the new tests, TypeScript, build and Worker dry-run; fix any failures before merge.
2. Merge only after the PR head is green. Then verify the exact main SHA and its Cloudflare deployment.
3. Run a signed-in Android smoke test:
   - one-time D1 owner activation if not already done, then password-only login;
   - fresh API-Football browser scan using the key already saved locally on the phone;
   - verify eligible fixtures, odds pagination, accepted bookmaker names, locked odds and prediction eligibility;
   - verify auto MAIN/MEGA/JACKPOT coupon writes, €5 stakes and visible selected market for every saved leg;
   - verify result diagnostics, a confirmed real result (only when both feeds agree), and subsequent prediction/coupon settlement;
   - verify JSON/CSV export and import/restore without overwriting existing IDs;
   - verify owner isolation and rollback behavior.
4. Production health readiness and green CI are not substitutes for the signed-in Android E2E test.
5. Keep `production_cutover=false`, `user_data_migrated=false` and Supabase intact until every required gate is verified.

## Results-sync baseline evidence

The baseline deploy health output showed a scheduled automatic results run with 4 due matches, 2 provider dates requested, 0 dual-source confirmations, 0 verified results saved, 0 predictions/coupons settled, and no provider errors. This is not sufficient to conclude that either feed is broken: the prior summary did not expose per-source match coverage or rejection reasons. The diagnostics in this branch are intended to identify the actual reason on the next verified run.

## Android-only user boundary

- The API-Football key remains in browser-local storage on the user's device. Do not request it in chat or move it into repository code.
- The owner setup/recovery code remains a Cloudflare Production secret. Do not print it, request it in chat or commit it.
- Do not use TinyFish or require a desktop/self-hosted runner.


## Production release verification update — 2026-12-17 22:53 Europe/Brussels

### PR #219 merged and deployed
- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/219
- Squash merge commit on `main`: `95b4b104c99451ac9efe132ddc755723d7f5010f`.
- PR-head CI: `50176866236`, SUCCESS; test suite, TypeScript, production build, Cron handler validation and Wrangler dry-run all passed.
- Main CI: `50177192220`, SUCCESS; 49 test files, **375 tests passed**, TypeScript, production build, generated Cron/scheduled handler and Wrangler dry-run passed.
- Production Cloudflare deployment: `50177192228`, SUCCESS.
- Deployed Worker version: `12f553ff-9f5c-4fa6-8a81-1817e3aa7038`.
- Four remote D1 migration commands succeeded with `No migrations to apply`; no schema changes were added by this PR.
- Post-deploy health endpoint returned `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, API-Football key configured and transport `direct`.
- Production databases `main`, `predictions_a`, `predictions_b`, `odds` each reported `ready=true`, 9/9 migrations and `missing_tables=[]`.
- Health still correctly reports `production_cutover=false` and `user_data_migrated=false`; Supabase remains intact as rollback/source.

### New production result-sync diagnostics
- The deployed D1 scheduled result-sync code now records source candidate counts, ESPN mapping/league/fixture coverage, checked/ambiguous D1 candidates, and per-reason two-source non-confirmation counts.
- The Results page displays these diagnostics after the user manually requests a sync.
- Settlement rules are unchanged: one exact fixture in both FootyNomad and ESPN, matching terminal status, and matching scores (or matching void status).
- The post-deploy health snapshot still showed the previous scheduled run at 22:30, with 4 due matches, 30 excluded from the intentionally narrower domestic-league settlement scope, 0 dual-source confirmations and 0 settlements. This pre-deploy row does **not** contain the new reason counters and is not evidence that the two feeds are broken. The next scheduled/manual run is needed to observe those new counters.

### Non-blocking external status
- Vercel continued to report its free-plan daily deployment limit. Vercel is not the production target; the canonical Cloudflare Worker deployed successfully.

### Remaining release gates (not complete)
1. Signed-in Android D1 owner activation/password-only login smoke test, if not already done by the user.
2. One controlled authenticated API-Football scan using the key already saved in the browser; verify fixture scope, odds pagination, returned bookmaker names, freshness and the immutable first price.
3. Verify automatic MAIN/MEGA/JACKPOT coupons are persisted, each shows its selected market, €5 virtual stake, locked price and correct totals; do not make real bets.
4. Observe the new dual-source result diagnostics and verify a genuinely confirmed result settles predictions/coupons once, without duplicates.
5. Export and restore a D1 JSON/CSV backup on Android; verify owner isolation and rollback behavior.
6. Only after every route and E2E gate is proven may data migration flags be changed or Supabase decommissioned.

Do not report the product as 100% complete while signed-in Android E2E and full source/rollback cutover remain unverified.


## Production update — PR #220–#222 deployed (2026-12-17 23:09 Europe/Brussels)

### PR #220 — scope coverage on Results
- Merge commit: `0070e5eea9671a19f032631bf8cfc8a401945dd8`.
- Main CI `50178006070`: SUCCESS; 49 files / 375 tests, TypeScript, build, Cron and Wrangler dry-run passed.
- Cloudflare deploy `50178006078`: SUCCESS; four D1 databases ready (9/9 migrations each).
- Adds the due/in-scope and out-of-scope counts and provider-date coverage to the Results-page manual sync report.

### PR #221 — latest provider sync health in Settings
- Merge commit: `41b7eb35febc0d1f11c0591b108e54176417a0a9`.
- PR CI `50178563306`: SUCCESS; app tests, TypeScript and build passed.
- Main CI `50178801633`: SUCCESS; Cloudflare deploy `50178801895`: SUCCESS.
- Settings now renders the latest read-only FootyNomad+ESPN and FootyNomad+Highlightly sync summaries, including run time/status, source coverage, matched fixtures and settlements.
- Missing values render as unavailable (—), not as zero.

### PR #222 — detailed provider/fixture matching diagnostics
- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/222
- Merge commit: `1815d8d8774087e4a81525c1b7ce9e69d661ae62`.
- PR head after TS correction: `74e779022316f6e90cc2a171541202e43d756596`.
- PR CI `50179793080`: SUCCESS; 49 test files / **376 tests passed**, TypeScript, production build, Cron and Wrangler dry-run passed. Cloudflare preview check succeeded.
- Main CI `50180040077`: SUCCESS; 49 test files / **376 tests passed**, TypeScript, build, Cron and Wrangler dry-run passed.
- Production deploy `50180039955`: SUCCESS; Worker version `4098c12b-256d-4645-a579-7d5419dddeec`.
- No D1 migrations were pending; all four remote migration commands reported `No migrations to apply`.
- Post-deploy health returned `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, API-Football key configured and Highlightly key configured. Provider policy remains `dual-source-agreement-required`.
- Production D1 `main`, `predictions_a`, `predictions_b`, `odds` each reported ready, 9/9 migrations and no missing tables.
- Production cutover flags remain **`production_cutover=false` and `user_data_migrated=false`**; keep Supabase intact as rollback/source.

### Diagnostics now implemented (next run will populate latest new fields)
- ESPN sync now persists the league slugs requested, fixture counts per slug, failed ESPN slugs, and human-readable competition mapping omissions.
- Highlightly sync now persists: events parsed for the Brussels date, malformed/out-of-date provider events, D1 candidates, exact team-pair matches, kickoff-window matches, team-name misses, kickoff mismatches, and ambiguous fixtures.
- The Results page displays ESPN per-league coverage and mapping failures. Settings shows the detailed Highlightly match diagnostics as part of the latest provider run.
- Matching and settlement policy are **unchanged**. Each result still needs exact independent-source fixture identification and matching terminal status/score (or matching void status). No single-source settlement is permitted.
- Regression tests cover missing team pairs, kickoff mismatch and ambiguity.

### Last production sync evidence — IMPORTANT: rows predate PR #222 runtime
The health snapshot taken immediately after the PR #222 deployment contained these previous run rows:
- FootyNomad+ESPN run at 23:00: 4 eligible/due matches; 30 excluded by the current narrower settlement scope; FootyNomad returned 4 candidates; 4 ESPN leagues queried; ESPN returned 1 fixture; 0 confirmations; all 4 rejections were `ESPN_MATCH_NOT_UNIQUE`; no provider HTTP errors and no unmapped competitions.
- FootyNomad+Highlightly run at 22:45: 4 due matches; provider returned 140 events across 2 pages; 0 matched D1 fixtures; no provider HTTP errors.
- These run summaries were generated before the PR #222 deployment and therefore do not yet contain the newly added per-league and Highlightly rejection counters. Do not infer the new diagnostics are zero. The next post-deploy scheduled Highlightly run and/or authenticated manual Results refresh must produce fresh summary JSON before changing provider matching code.
- No result, prediction, coupon or bankroll was settled by this health run.

### Remaining gates — application is not yet 100% complete
1. On Android, sign in with the existing D1 owner account and confirm the session is retained on reopen.
2. In Settings, press **Sprawdź bazy D1** and inspect the new “Ostatnie synchronizacje wyników” panel after a post-deploy run.
3. In Results, manually press **Odśwież** once to create fresh FootyNomad+ESPN diagnostics; inspect requested ESPN slugs, events by league, and unconfirmed reasons. Do not keep refreshing just to consume API quota.
4. Run one controlled API-Football scan from the phone's browser using its already-saved local key; verify eligible fixtures, odds pagination, accepted bookmaker names, freshness and immutable first quote.
5. Verify the app automatically persists virtual MAIN/MEGA/JACKPOT coupons, €5 stakes, correct potential returns and the visible selected market for every saved coupon leg. Do not make real bets.
6. Verify a real match result only settles after two-source agreement, then confirm each prediction/coupon settles once without duplicates.
7. On Android, export/restore JSON and CSV and verify only missing IDs are added; verify owner isolation and rollback behavior.
8. Keep Supabase and both D1 cutover flags unchanged until all checks, user-data migration and rollback proof are complete.

## Current completion boundary
CI and Worker deployment are green, but this is **not 100% product acceptance**. The authenticated Android end-to-end checks and final Supabase source/rollback cutover are still open. Do not claim completion until those gates pass.
