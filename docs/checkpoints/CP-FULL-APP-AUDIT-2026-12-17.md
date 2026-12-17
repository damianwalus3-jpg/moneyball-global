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
