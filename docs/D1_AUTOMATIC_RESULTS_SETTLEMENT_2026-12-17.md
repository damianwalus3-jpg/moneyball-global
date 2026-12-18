# D1 automatic result settlement — 2026-12-17

## Goal
Automatically check finished matches without requiring the user to keep the Android app open. Update verified match results, predictions, coupon legs, coupon status and the official virtual bankroll ledger in Cloudflare D1.

## Scheduled execution
- Cloudflare Worker cron: every 30 minutes.
- Worker entrypoint: `src/server.ts` exports `scheduled()` and invokes `runD1AutomaticResultSync`.
- Last-run diagnostics are persisted in `moneyball_result_sync_runs` and exposed read-only via `/api/d1/health`.
- New additive migration `0008_d1_automatic_results_sync.sql` creates that table.
- Deployment workflow applies pending migrations to all four production D1 databases and verifies 8/8 migrations.

## Result-source policy

1. **This is a dedicated result-settlement task, separate from the existing API-Football tasks.** API-Football remains enabled for its existing fixture, odds and other application workflows; its transport, key, relay and operational jobs are not removed or repurposed by this change.
2. The D1 result-settlement task itself does not call API-Football and does not use its key, proxy URL or relay. The primary result feeds remain FootyNomad and ESPN.
3. When exactly one primary feed is missing an exact fixture, the result task may use TheSportsDB, OpenLigaDB or OpenMatchday as a second independent observation. TheSportsDB is queried by exact home/away/date and its `idAPIfootball` cross-reference must equal the API-Football fixture ID stored in D1. OpenLigaDB is currently enabled for Germany's Bundesliga, 2. Bundesliga and 3. Liga, with exact normalized teams, Brussels date, kickoff within six hours and an `After90Minutes` result required.
4. Accept a result only when two distinct sources each return exactly one matching fixture, on the same Brussels day, with the same normalized home/away teams, kickoff within six hours, matching final/void state and identical non-negative integer score. Postponement/cancellation is accepted only when both feeds agree.
5. A third provider never overrides an existing source disagreement, duplicate/ambiguous fixture, incomplete score or non-final state. Missing fixtures, ambiguous matches, source disagreement, still-live/scheduled states or provider errors leave the match and coupon leg pending. No score is guessed.
6. TheSportsDB free v1 event search has a one-result free endpoint limit and a published 30-requests/minute limit. Moneyball caps additional TheSportsDB queries at eight per 30-minute cron run and only queries a fixture when one primary source is missing. The OpenLigaDB adapter fetches only supported German leagues represented by due matches in the current batch. OpenMatchday fetches at most eight relevant European 2026/27 results CSVs per cron run, rotating competitions over successive runs; it accepts only row-level source values `fixturedl`, `soccerway` and `fd.co.uk` and excludes `espn` and `openligadb` records.
7. OpenMatchday is not counted as independent from ESPN or OpenLigaDB: only its row-level source values `fixturedl`, `soccerway` and `fd.co.uk` are eligible. Its published CSV date/time convention uses fixed CET-1, which is converted by the existing tested helper. The dataset is refreshed daily, is not live, is provided for personal/non-commercial use, and requires attribution to open-matchday. Moneyball's Results panel displays the attribution. Football-Data.co.uk's public fair-use policy limits automated downloads to at most twice weekly; it is therefore not polled by the 30-minute settlement cron.
8. The result task reads only due match rows whose existing fixture records have `source = 'API-Football'`; this field is a local fixture/catalog origin filter, not an API-Football request. API-Football transport is not used to fetch results in this task.
9. Pending fixtures remain eligible for retry for 180 days (the full current season). Due-match rows (maximum 400 per run), result dates (maximum four per run) and ESPN leagues (maximum eight per date) rotate on each 30-minute cron slot so larger backlogs, older dates and leagues beyond the first eight cannot be starved indefinitely.

## Settlement and accounting
- Verified final scores are upserted into `match_results` with `verified=1` and an explicit source label (`FootyNomad+ESPN`). API-Football's independent application workflows are not changed.
- Match status becomes finished only after a verified final score. Confirmed postponed/cancelled/abandoned fixtures void pending predictions and coupon legs.
- Supported prediction settlement: 1X2, Double Chance and the eight existing GOALS selections (BTTS and O/U 1.5, 2.5, 3.5). Unsupported selections remain pending rather than being guessed.
- Predictions are updated in the main D1 database and both prediction shards.
- Coupon legs are updated in the main operational D1 database. The coupon finance calculator evaluates actual leg count (including variable-leg JACKPOT), void legs and the stored frozen odds.
- A coupon is financially settled only when its result state is determined. A lost leg can settle an accumulator as lost immediately; other legs may still receive their final result later.
- Return/refund ledger writes use the existing unique coupon-return index and a single D1 batch, then rebuild the owner's running balance. The original €5 stake remains unchanged.
- PAPER coupons are excluded from official bankroll accounting.

## Tests and verification required
- Unit tests cover final/void/live public provider statuses, exact fixture identity, valid scores, all supported prediction markets, FootyNomad and ESPN parsing, TheSportsDB API-Football ID cross-checks, OpenLigaDB 90-minute results, OpenMatchday CSV quoting/source filters/team aliases/fixed CET-1 conversion, exact dual-source confirmation, conflicting scores and ambiguous fixtures.
- CI must pass tests, typecheck, production build and Wrangler validation.
- Production deployment must apply all four D1 migrations and pass the live `/api/d1/health` check.
- First live cron result must be inspected through `automatic_results_sync` in the health response. A green deploy alone is not proof that any real match has been settled.
- An authenticated Android check is still needed to inspect actual coupon payout, loss and bankroll values in the UI.

## Cost boundary
No new paid provider, relay host, VPS or billing resource is provisioned by this change. If the existing API-Football dedicated relay is not configured, the Worker uses the free dual-source fallback. The free fallback will intentionally leave fixtures pending when it cannot obtain two agreeing sources.

## Final merge and production deployment — 2026-12-17
- PR #150 merged; core commit: `82f0698e8b13a504301e7dc91f697f93dfe13716`.
- PR #151 and #152 were used to correct the Wrangler D1 migration command; the final command-only fix PR #153 merged as `8155cf314c12bb8ecd65499422b52989e871b7ed`.
- Main CI run `50054749251` completed SUCCESS.
- Cloudflare deployment run `50054749409` completed SUCCESS; deployed Worker version `9f1e2314-365f-4a6f-8ed9-45ac60e2e67d`.
- Production health verification returned `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`.
- All four production D1 databases passed: main 8/8, predictions_a 8/8, predictions_b 8/8, odds 8/8 migrations; no missing required tables.
- The dedicated result scheduler uses only FootyNomad and ESPN. API-Football transport, key, relay documentation and existing API/odds tasks remain available and separately managed.
- At deployment health check, `automatic_results_sync=null`, which means the first scheduled invocation had not yet written a run record. Do not claim a real coupon has been automatically settled until a later health response shows a completed run with verified results and coupon counts.
- Production cutover and historical user-data migration remain false; this change does not migrate or rewrite old user data.

## First runtime verification still pending
After the next 30-minute cron boundary, inspect `/api/d1/health` and require `automatic_results_sync.completed_at` with status `success` or `partial`. A zero-result run proves the scheduler executed but not that a coupon was settled. For a real settlement, require `verified_results_saved > 0`, `predictions_settled > 0` and/or `coupons_settled > 0`, then inspect the authenticated coupon archive and bankroll ledger on Android.