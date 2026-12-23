# CP-GLOBAL-HISTORY-AND-WORLD-ARCHIVE-2026-12-23

## Release state

- Project: MONEYBALL GLOBAL
- Repository: `damianwalus3-jpg/moneyball-global`
- Branch: `main`
- Runtime merge commit: `bdf1534b9ffafa71ddd623a32e430b605c09a700`
- Subsequent `main` commits in this checkpoint sequence are documentation-only; the deployed runtime version remains the Worker version listed above.
- Production: Cloudflare Worker `https://moneyball-global.damianwalus3.workers.dev`
- Cloudflare Worker version: `386b54ae-aefe-474d-a9ff-ae4cb94fabaf`
- Worker production deployment run: [51319358320](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51319358320) — SUCCESS.
- Main CI run: [51319358319](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51319358319) — SUCCESS.
- Health endpoint: `/api/d1/health`; all four D1 databases are ready with 17/17 migrations and no missing tables.
- Historical-data safety: no artificial scores, xG, odds, team history or forecast rows are generated. GLOBAL Beta remains analysis-only; coupon generation remains disabled for this mode.

## Diagnosis from the user's 2026-12-23 Android screenshot

The completed GLOBAL scan found 53 world fixtures, 49 pre-match fixtures, and only 6 fixtures with sufficient team history. API-Football was skipped due to provider cooldown, and odds were intentionally omitted.

The server-side GLOBAL scan route explicitly passed an empty shared-archive history set for GLOBAL. It consequently depended on owner-scoped verified history, which could not provide broad coverage for worldwide teams. A second issue was that the main Poisson prediction path did not pass the target competition into the history selector, even though a helper path already did. This could have allowed history across competitions to be treated as eligible.

## Merged repair — PR #505

- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/505
- Merge commit: `bc0668b128490eeb1ce0b7d9f36dd13e27c25c84`
- CI: [51308644902](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51308644902) — SUCCESS.
- Production deploy: [51309230764](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51309230764) — SUCCESS.

### Delivered

1. GLOBAL scans now read the same provider-verified shared D1 archive as the European scan, tagged as `GLOBAL_ARCHIVE` so provenance remains distinct.
2. The main GLOBAL Poisson path now supplies the exact target competition to the history selector.
3. Shared history is filtered by exact team match, country and target competition. Generic `World` / confederation records are admitted only for an explicitly allowlisted senior men's continental club cup; domestic results are never borrowed across countries or competitions.
4. The OpenFootball importer now includes worldwide JSON sources (Argentina, Brazil, China, Colombia, Japan, MLS, Copa Libertadores, Turkey) and Football.TXT sources (Mexico, Australia, Morocco, Algeria, Egypt, Nigeria, South Africa, Saudi Arabia, Israel, Costa Rica).
5. The JSON importer accepts the documented top-level score-pair format as well as nested full-time scores. A Football.TXT parser imports only dated, fully scored senior results; unfinished/postponed fixtures are ignored.
6. The importer cursor was versioned to `openfootball_global_archive_v3` so the expanded list is processed without discarding existing archive rows.
7. No D1 migration was required.

### Validation

- 96/96 test files passed; 1152/1152 tests passed.
- Supabase Edge Function type-check, TypeScript, app build, Cron handler verification and Wrangler D1 dry-run passed.
- Production deployment succeeded.
- All four production D1 databases (main, predictions_a, predictions_b, odds) verified 17/17 migrations, no missing tables.

## Production data import snapshot

Read from the deployed public read-only health endpoint on 2026-12-23:

- Importer: enabled; status `active`.
- Dataset: `openfootball_global_archive_v3`.
- Expected source files in the importer queue: 68.
- Worldwide OpenFootball league seasons complete: 9.
- Running / failed seasons: 0 / 0.
- Imported fixtures: 2,080.
- Completed results: 2,080.
- Last processed path: `middle-east/saudi-arabia/2024-25_sa1.txt`.
- Last import timestamp: `2026-12-23T11:10:40.121Z`.

The scheduled importer is configured for `10,25,40,55 * * * *` and processes at most three files per run to stay within free-tier resource limits. The queue is therefore still in progress; the snapshot is not the final worldwide archive. It must not be described as 68/68 files completed.

## Merged live diagnostics — PR #507

- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/507
- Merge commit: `bdf1534b9ffafa71ddd623a32e430b605c09a700`
- CI: [51319358319](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51319358319) — SUCCESS.
- Production deploy: [51319358320](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51319358320) — SUCCESS.
- Worker version: `386b54ae-aefe-474d-a9ff-ae4cb94fabaf`.

The public `/api/d1/health` endpoint now exposes aggregate-only archive status: enabled flag, dataset cursor, expected file count, processed path/timestamp, completed/running/failed worldwide league seasons, imported fixtures/results and last import timestamp. It exposes no owner IDs, accounts, user data, coupon details, API keys or odds.

## Remaining operational verification

1. Let scheduled import batches continue through the remaining v3 queue. Re-read `/api/d1/health` and confirm the completed-season, fixture and result counts increase with no persistent errors.
2. The user's existing Android screenshot predates PR #505. A fresh authenticated GLOBAL scan from the user's app is still required to confirm how much of the newly imported history matches that day's 49 pre-match fixtures and raises the `has sufficient history` count. The assistant does not have the user's authenticated Android session and did not trigger a user-owned scan.
3. GLOBAL Beta must remain analysis-only until a separate reviewed release enables odds, EV, coupon eligibility and settlement for GLOBAL.

## Invariants

- Never defeat API-Football 429/cooldown or rotate keys to evade provider limits.
- Do not use cross-country or cross-competition team history.
- Do not invent missing history, scores, xG, odds or forecast probabilities.
- Do not mark the worldwide archive as complete before all intended source files have been verified in D1.
- Do not change coupon, bankroll, staking, P/EV or bookmaker eligibility rules in this checkpoint.
- Do not claim a GLOBAL prediction-coverage improvement until the user completes a fresh authenticated scan and its aggregate report confirms it.
