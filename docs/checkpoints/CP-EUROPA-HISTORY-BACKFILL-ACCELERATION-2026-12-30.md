# CP — EUROPA historical backfill acceleration — 2026-12-30

## Objective
Increase the rate at which the existing shared EUROPA archive fills missing historical team results, while preserving the ten-distinct-verified-match gate and the established geographic Europe / senior men's scope.

## Production baseline independently rechecked
Read-only GET: `/api/d1/health` on the Cloudflare production Worker.

- All four D1 databases are ready with 36/36 required migrations and no missing tables.
- OpenFootball: 147/147 league-season rows complete; 30,410 imported fixture/result rows; 0 running, 0 failed.
- CC BY 4.0 public results: 68/68 selected European leagues complete; 36,087 result rows; 28 countries; archive start 2024-01-01.
- API-Football key is configured; browser history remains a quota-aware fallback.
- The mobile scan screenshot showed API-Football archive backlog with 1,270 queued league-seasons and 548 with no API coverage at that time. This is separate from the 68/68 CC BY and 147/147 OpenFootball counters.

## Source inventory audit
- Current upstream `ddevetak/football-results-dataset` inventory lists 92 leagues and 76,805 matches under CC BY 4.0. It has no current-season feed, odds, xG or lineups.
- Compared its `leagues.csv` inventory against Moneyball's `EUROPEAN_PUBLIC_RESULTS_LEAGUES` allowlist (68 entries).
- Every remaining row outside Moneyball's allowlist is intentionally excluded by the current policy:
  - women: Belgium Super League Women, France Division 1 Women, Germany Frauen-Bundesliga, Sweden Allsvenskan Women;
  - youth: Italy Primavera 1;
  - geographic-out-of-scope under the project's UN M49 Europe boundary: Azerbaijan and Turkey competitions.
- The existing 68-league allowlist already includes Portugal Liga Portugal 2, Spain's regional groups, Netherlands Tweede Divisie, German Regionalliga North, English National League North/South and other lower divisions. No second parallel public-results importer is needed for those.

## Existing history path — confirmed
The production EUROPA reader already combines:
1. owner-verified D1 match results;
2. shared `mb_european_archive_fixtures` populated by API-Football and OpenFootball;
3. the 68-league `mb_european_public_results` CC BY 4.0 archive.

The reader checks past-only results, country/team identity, finished match status, complete integer score pairs and duplicate protection. It uses up to 80 matches per team for model features. The user-facing 10/10 gate applies to distinct verified history for each team. Missing xG stays null and is not fabricated.

The API-Football browser lookup is an optional fallback, not the normal persistent shared-history source. Its `history_complete` flag means lookup transport completed; `history_ready` separately requires every target team to have at least ten unique matches.

## Change on this branch
- Increase API-Football archive importer budget from 2 to 5 requests per 15-minute Cron slot.
- Keep a 500 ms inter-request gap (2 requests/second), below the provider's published Pro ceiling of 300 requests/minute / 5 requests/second.
- Maximum bounded archive use becomes 5 × 4 × 24 = 480 calls/day (6.4% of Pro's 7,500 daily calls).
- Preserve the existing shared API-Football circuit breaker: any rate-limit cooldown still defers the importer.
- Preserve current/newest season priority for fixtures and standings.
- Keep the existing 68-league public dataset, its attribution, 2024 public archive cutoff and parser.
- No change to model probability, calibration, 10/10 team-history eligibility, 55% coverage, EV, odds selection, coupon size, stake or bankroll.

## Files
- `server/utils/d1-european-season-archive.ts`
- `server/utils/d1-european-season-archive.test.ts`
- `docs/checkpoints/CP-EUROPA-HISTORY-BACKFILL-ACCELERATION-2026-12-30.md`

## Validation and release boundary
- Change is on branch `perf/europa-history-backfill-20261230`.
- Test expectation updated from 192 to 480 maximum API calls/day.
- This is not a claim that the branch has passed CI or been deployed. Cloudflare preview build, tests, Worker build, production deploy and subsequent live archive progress must be observed before calling the acceleration active.
- No external subscription was purchased and no user API key or account setting was changed.
- No live D1 rows, forecasts, coupons or wallet/settlement records were modified by this source change.

## Important limit
No provider can guarantee ten previous results for every scheduled fixture. Brand-new clubs, promoted teams, rebranded entities, competitions with incomplete feeds and teams outside the allowed geography may legitimately have fewer than ten eligible prior results. Such fixtures remain blocked until real, correctly matched data fills the gap. Do not lower the threshold or infer results from standings.

## Next gates
1. Open a PR and wait for Cloudflare preview build and automated validations.
2. Merge only after successful validation.
3. Verify production Worker deploy and health.
4. Monitor archive counters and season errors after successive Cron slots.
5. On the next authenticated EUROPA scan, compare per-fixture home/away history counts and confirm 10/10 readiness from actual D1 reads.


## Post-merge and production deployment — 2026-12-30

- PR #810 merged to `main`: https://github.com/damianwalus3-jpg/moneyball-global/pull/810
- Merge commit: `c3af1cef3702389539f5618b15ce938762d4c596`.
- PR Moneyball CI #4637 (run `52850781033`): **SUCCESS**, all 36 steps passed, including tests, type-check, build, Cron handler validation and Wrangler dry-run.
- Main Moneyball CI #4638 (run `52851168807`): **SUCCESS**, all 36 steps passed.
- Cloudflare production deployment #2062 (run `52851168885`): **SUCCESS**, all 31 steps passed. Worker version: `f76b5e5f-6cdd-4329-9b77-8e580c1bcd2b`.
- Production D1 verification after deploy: all four databases ready at 36/36 migrations, no missing tables; login smoke test and ephemeral-owner login/session E2E passed.
- Post-deploy read-only `/api/d1/health`: `ok=true`; OpenFootball remains 147/147 complete with 30,410 imported fixture/result rows; CC BY EUROPA archive remains 68/68 complete with 36,087 results in 28 countries.
- The archive counters had not yet advanced in the immediate post-deploy health snapshot; the first scheduled 5-request batch after deployment is still required to verify the increased import throughput in production.
- Vercel preview is still rate-limited by its free daily deployment cap. The production deployment path is Cloudflare and completed successfully; Vercel failure did not block production.
- The source change is now live in production. It does not claim that every target team already has 10/10: that requires the next authenticated EUROPA scan and actual fixture-level counts. Fixtures without ten real prior results remain blocked.
