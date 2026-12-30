# CP-EUROPA-PROPOSALS-FREE-ODDS-DEPLOY-2026-12-30

## Production release
- PR #798 merged into main: https://github.com/damianwalus3-jpg/moneyball-global/pull/798
- Squash merge commit: `5a23c7643b22f8dc4104e952ccd5d2eac0b53c28`.
- Moneyball CI #4584: SUCCESS; the preceding PR CI #4583 reported 1710/1710 tests, TypeScript, build, Cron handler validation and Wrangler dry-run all successful.
- Cloudflare deploy #2048: SUCCESS. Production deployment, type-check, build, generated Cron handler check and Wrangler build passed.
- All four production D1 databases have 36/36 migrations and no missing tables: main, predictions_a, predictions_b, odds.
- Production password-login smoke test passed; ephemeral synthetic owner password verification, session creation and authenticated coupon-page data read passed.
- Production health: `schema_ready=true`, `propline_api_key_configured=true`, all four D1 databases ready.

## Current live source state — checked after deploy
- Existing OpenFootball archive: active, 141/147 league seasons complete, 29,861 imported fixtures/results. Six seasons remain incomplete; this is not described as fully complete.
- Existing GLOBAL public results dataset: complete, 13/13 files, 5,110 results.
- New EUROPA public results dataset (68 selected European senior competitions, CC BY 4.0, cutoff 2024-01-01): `not_started`, 0/68 imported, 0 rows at the health check. Code and migration are deployed; population is not yet verified.
- New EUROPA PropLine scheduler: `not_run`, 0 requests and 0 quotes at the health check. Code is deployed and the key is configured; a successful EUROPA odds poll is not yet verified.
- Existing GLOBAL PropLine scheduler: `complete` at the health check; provider catalogue included the Belgian Pro League. This does not prove that the EUROPA scheduler has run.
- Health endpoint: https://moneyball-global.damianwalus3.workers.dev/api/d1/health

## Expected behavior
- A candidate with the exact missing-fresh-quote rejection is retained as a proposal; a candidate with a fresh quote but EV below +3% is not mislabeled as waiting for odds.
- Proposal records have no quote, EV, stake or return and do not touch the bankroll.
- Active coupon creation still requires a genuine current, confirmed prematch quote for the exact fixture, market and selection, plus the server-side EV gate.
- A proposal changes to `PROMOTED` only when one successfully saved active coupon contains all its legs.
- EUROPA odds polling uses today/tomorrow only, with at most six league scopes per half-hour. Combined GLOBAL+EUROPA ceiling is 960/1,000 PropLine free requests/day, leaving 40 requests of quota headroom.
- Historical results and live odds have different coverage: 68 historical competitions are allow-listed, while PropLine's published Free feed currently lists 49 soccer leagues. No price is fabricated for unsupported leagues/markets.

## Remaining operational verification
1. Recheck `/api/d1/health` after the next applicable Worker cron slots.
2. Confirm `european_public_results_dataset.completed_leagues` increments and `results` becomes non-zero; monitor failed league files before calling the archive sufficiently populated.
3. Confirm `europe_propline_odds_scheduler.status` is complete and `quotes_saved` / `fixtures_with_quotes` show actual live EUROPA values.
4. Run an authenticated EUROPA scan on Android and verify: candidates with no exact price appear in the separate proposals queue; a fresh matching price can be selected on a later scan; only fully price-validated coupons enter the active coupon list.
5. Verify proposal status promotion and verify proposal creation does not change bankroll transactions.

## Honest release status
Cloudflare application and migration deployment are successful. New proposal code is live. The 68-file EUROPA public-history import and first EUROPA PropLine poll are not yet confirmed by production health, and full Android end-to-end coupon-generation verification has not yet been performed. Do not mark the complete data/odds workflow as fully proven until those checks pass.

## Post-merge verification update — 2026-12-30 18:09:52 UTC

### Merged recovery release
- PR #793 merged into `main`: https://github.com/damianwalus3-jpg/moneyball-global/pull/793
- Merge commit: `acf0984d83efee077012f1a81fe40565fe7f8c93`.
- Superseded duplicate PR #792 was closed after its useful fixes were incorporated into #793.
- Main Moneyball CI run #52809445735: SUCCESS; 148/148 test files and 1713/1713 tests passed; type-check, build, Cron handler validation and Wrangler dry-run passed.
- Cloudflare production deploy run #52809445640: SUCCESS; Worker build/deploy, archive/index checks, D1 readiness and auth smoke tests passed.
- Production login smoke test and ephemeral-owner login/session end-to-end test passed. This is not a substitute for the user's own authenticated Android/browser test.

### Production D1 health snapshot
- Captured by the deployment verification at 2026-12-30 18:09:52 UTC.
- `schema_ready=true`; all four production D1 databases are ready with 36/36 migrations and no missing tables.
- Durable migration markers `core`, `predictions_a`, `predictions_b`, `odds_dependencies` and `provider_odds` are all `complete`.
- API-Football and PropLine keys are configured in the Worker.
- `production_cutover=false` remains intentional and must not be changed before the authenticated Android E2E and rollback gates pass.

### EUROPA free data is now running
- Public historical results dataset status: `in_progress`, 1/68 selected European senior competitions imported, 349 result rows, last processed league `austria2`.
- Historical result cutoff remains 2024-01-01. The dataset uses CC BY 4.0 and is separate from GLOBAL.
- Do not call the 68-league archive complete yet. Remaining leagues must continue through scheduled bounded imports and any failed files must be diagnosed.

### EUROPA free odds poller is now verified
- Scheduler status: `complete`, slot `999252`, 3/3 scopes queried, 14 matches queried from 19 eligible matches.
- Four provider requests, 15,759 quote records saved, 45 provider fixtures observed, 12 fixtures with quotes.
- Provider status `imported`, no unsupported scopes and no recorded scheduler error in this health snapshot.
- Daily budget ceiling remains 336 EUROPA requests; combined GLOBAL+EUROPA ceiling remains 960/1,000 requests. No prices are fabricated for unsupported leagues or markets.

### Remaining operational and Android verification
1. Continue scheduled EUROPA history imports and verify completed leagues/results increase; 1/68 is only the first confirmed batch.
2. Repeat a read-only health check after later Cron slots to confirm history progress and continued odds updates.
3. On the user's Android browser, run an authenticated EUROPA scan using the locally saved API-Football key. Verify history readiness, quote freshness, quote-less proposal retention and active-coupon promotion.
4. Verify proposal creation does not change existing coupons, bankroll transactions or settlements.
5. Keep the Supabase/production cutover boundary unchanged until real Android E2E and rollback rehearsal pass.

### Safety and scope
- EUROPA retry cooldown is 15 minutes; the active EUROPA page refresh interval is 30 minutes.
- EUROPA quotes older than 3 hours are re-probed; GLOBAL retains its existing 6-hour quote-freshness policy and 3-hour refresh cadence.
- EUROPA fixture-specific probes are bounded to 30 per scan and remain subject to provider quota.
- Coupon gates remain unchanged: calibrated probability above 65%, verified history and model coverage requirements, exact fresh prematch quote, EV at least +3%, fixed €5 virtual stake.
- Quote-less proposals remain non-financial records; no odds/EV/stake/return are invented and bankroll is not changed.
- No existing coupons, settlements, results or bankroll transactions were rewritten by this code release.

## Final 68-league backfill release update — 2026-12-30 18:36 UTC

### Production releases
- Minute-Cron backfill release merged as `1444ae1530c89c5e257a9836d8c4fce633600cf5` (PR #799).
- D1 overload verification retry merged as `f4134fdd4945a0ab402de3de61e1d186387be700` (PR #800).
- Serbia source-key fix merged as `66931e63076ea3319167670497e6ab4b293593a3` (PR #801).
- Duplicate Serbia PR #802 was closed unmerged because PR #801 already contained the same source mapping plus the importer retry correction.
- Main CI run `52814281868`: SUCCESS.
- Cloudflare deploy run `52814281839`: SUCCESS. Worker publication, cron validation, all production index checks, all four D1 databases, login smoke test and ephemeral-owner login/session E2E all passed.
- CI tests, type-check, build, generated Cron handler check and Wrangler dry-run all passed.
- Temporary Vercel Preview rate-limit status is not a production blocker; production host is Cloudflare Worker `moneyball-global`.

### Production data snapshot
Captured by the deployment health check at 2026-12-30 18:36:41.802 UTC:
- `schema_ready=true`.
- Four D1 databases ready, each with 36/36 required migrations and no missing tables.
- EUROPA public-results archive: `in_progress`, 8/68 leagues, 3,036 completed results, 4 countries, last processed league `czech1`.
- History cutoff remains `2024-01-01T00:00:00.000Z`; source licence is CC BY 4.0.
- EUROPA PropLine scheduler: `complete`; 3/3 scopes queried, 14 matches queried, 4 requests, 15,777 quotes saved, 12 fixtures with quotes, no unsupported scopes and no error in the snapshot.

### Full 68-source audit
- All 68 manifest CSV paths exist in the upstream public repository.
- Before the Serbia correction, 67 files contained eligible completed results from 2024 onward, totalling 47,150 results.
- The Serbia CSV has 776 total rows and uses upstream `league=serbia1`, not `serbia`. The manifest now maps application key `serbia` to `source_league_key: "serbia1"`.
- Independent source check confirms 624 completed Serbia results from 2024 onward are eligible for import.
- PR #801 adds the Serbia mapping, a regression test that uses the actual production manifest, and immediate retry for a previous `EUROPEAN_PUBLIC_RESULTS_NO_ELIGIBLE_ROWS` state after a source mapping correction.
- All 68 sources are therefore expected to yield eligible data after the mapping fix. Do not mark the archive complete based solely on source availability; require the production counter to reach 68/68 and all league states to have positive imported_rows.

### Import execution
- Production Worker has a dedicated `* * * * *` Cron trigger for EUROPA public-results backfill.
- Each invocation imports one bounded allow-listed CSV using the existing idempotent upserts and D1 cursor. The minute trigger replaces an old 15-minute feed slot; it does not add a fifth Cron Trigger.
- GLOBAL public results, OpenFootball, Open-Matchday and G3 schedule retain their previous 15-minute cadence in the corresponding minute positions; 30-minute scan and other independent triggers remain unchanged.
- The minute schedule is confirmed in the generated Worker bundle and deployed production Worker.
- Current verified completion is 8/68. Remaining 60 league files will be imported incrementally by scheduled minute runs. Do not report 68/68 until a fresh production health response confirms it.
- Temporary D1 overload error 7429 during a post-deploy EXPLAIN check was addressed in PR #800 with bounded retry only for recognized overload responses; the exact index assertion remains strict.

### Safety/scope
- Europe-only senior competition allow-list remains 68 entries; no Africa/Asia sources added.
- No historical data before 2024-01-01 is imported.
- No user coupons, prediction rows, settlements, bankroll transactions or balances were modified by this release.
- GLOBAL selection rules, odds source policy, cadence and 6-hour quote freshness remain unchanged.
- Production cutover remains false; keep the existing rollback boundary intact.

### Next verification gate
1. Read production `/api/d1/health` after later minute Cron runs.
2. Confirm `completed_leagues=68`, `leagues=68`, `status=complete`, and result count above zero for every competition.
3. Investigate/retry any remaining `moneyball_import_state` league error; don't mark an empty/failed source complete.
4. Only then close the 68-league archive task.
