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