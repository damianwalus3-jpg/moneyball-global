# CP — OpenFootball real-source parser repair — 2026-12-30

## Production baseline before this repair
- EUROPA CC BY 4.0 archive: **68/68 leagues**, **36,087 results**, 28 countries, from 2024-01-01.
- Shared OpenFootball archive: **147 league-seasons**, 141 complete, 0 running, 6 failed, 29,861 imported results.
- The six failed rows were exposed through the sanitized public health diagnostic added in PR #803:
  - 2026 Czech Republic — Czech First League
  - 2026 Greece — Super League Greece
  - 2026 Scotland — Scottish Premiership
  - 2026 Switzerland — Swiss Super League
  - 2026 Turkey — Super Lig
  - 2024 Nigeria — Nigeria National League
- All six showed the common stored code `OPENFOOTBALL_IMPORT_FAILED`. The importer writes a more specific `last_error_detail` when the parser returns no valid fixtures.

## Root cause established from official upstream source files
The official OpenFootball `europe` files for all five 2026/27 European league-season paths exist on the upstream `master` branch. Their match rows use the valid format:
`Home Team 2-1 (1-0) Away Team`
The existing parser only recognized `Home Team v Away Team 2-1`, so it parsed zero match rows and raised `INVALID_OR_EMPTY_SEASON_FILE`.

The official Nigeria 2024/25 file exists in `openfootball/world`; it uses the supported `Home v Away 1-2` result layout but its standalone dates are numeric `DD.MM.` lines. The parser previously accepted only English weekday/month dates, so no Nigeria results were attached to a current date and the import also ended empty.

## Code changes on this branch
- Parse both score-before-away-team and `v`-separated Football.TXT result layouts.
- Preserve full-time and optional half-time scores.
- Parse both weekday/month dates and numeric `DD.MM.` date lines; the year rolls forward on a December-to-January transition for season files without an explicit date year.
- Add read-only public-safe failure reasons: source format not recognized, source file not found, upstream transient, other import error, or unknown. No raw detail or account/user/fixture identifiers are exposed.
- Add a one-time parser-version marker. After deployment, only rows that failed with the exact `INVALID_OR_EMPTY_SEASON_FILE` detail are requeued; existing fixture/result rows are not deleted. The normal bounded importer then re-fetches and idempotently upserts by stable source IDs.
- The per-run cap (3 files), OpenFootball cron slot, Europe geography rules, source IDs, 2024+ minimum season and existing model/coupon thresholds remain unchanged.

## Tests added
- European score-before-team rows with and without half-time score.
- Numeric date rollover from December 2024 to January 2025.
- One-time, idempotent retry of parser-empty failures only.

## Safety
- No API-Football key, request quota, bookmaker odds, forecasts, predictions, coupons, settlements, bankroll, or financial rows are touched.
- The retry only changes import queue/status metadata for OpenFootball rows with the exact previous parser-empty failure detail.
- Result rows remain source-isolated and are written through the existing stable-ID upsert path.

## First parser revision — deployed, but not sufficient
- Branch: `fix/openfootball-real-world-text-parser-20261230`; PR #805 was merged and Cloudflare production deploy succeeded.
- Production verification after the first retry showed Nigeria was recovered, but the five current European 2026/27 files still failed. The earlier synthetic tests had not reproduced the exact upstream indentation.

## Follow-up production diagnosis — 2026-12-30
- Inspected the actual first 45 lines of all five official OpenFootball Europe source files (Czech Republic, Greece, Scotland, Switzerland, Turkey).
- Their date headings start at column 1, for example `Sat Jul 25 2026`; the v2 parser required two leading whitespace characters before named dates.
- Their timed result rows start with two spaces, for example `  17:00   FK Teplice  3-1 (1-0)  Bohemians 1905`; the v2 parser required at least four leading whitespace characters before fixture rows.
- This exactly explains why the v2 unit example passed (it used an indented date line and a four-space match row) while the official files still returned zero parsed rows.
- The 21:25 Belgium production health snapshot (20:25 UTC) showed 142/147 complete, 5 failed (the five European current-season files), 30,172 imported results. Nigeria was no longer failing and its 311-result file had been imported.

## Second parser revision — submitted for validation
- Parser version marker advanced to `score-before-teams-numeric-dates-and-real-indentation-v3`, which requeues only OpenFootball rows with the exact previous parser-empty failure detail, once.
- Named date headers now accept zero or more leading spaces and an optional weekday; numeric `DD.MM.` headings also accept source whitespace consistently.
- Both `v`-separated and score-before-away-team fixture rows now accept the actual two-space indentation used by official upstream timed match rows.
- Added regression coverage using representative actual source rows from all five failing competitions, including team names, FT/HT scores and source dates.
- Stable source IDs and idempotent upserts remain unchanged. No API-Football quota, bookmaker odds, forecasts, predictions, coupons, settlements, bankroll, or financial rows are touched.
- Do not claim the five imports are fixed until Moneyball CI passes, Cloudflare production deploy succeeds, and production health confirms 147/147 complete, 0 failed, with the result count increased.


## Second parser revision — merged and deployed
- PR: #806 — https://github.com/damianwalus3-jpg/moneyball-global/pull/806
- Squash merge commit on `main`: `ea15476bdfc500d26aafb0ef49cd47a8ecfd3476`.
- PR CI run #4617: **148/148 test files passed, 1,724/1,724 tests passed**; TypeScript type-check, build, generated Cron Trigger verification and Wrangler Worker dry-run all passed.
- Post-merge main CI run #4618: **success**.
- Cloudflare production deploy run #2059: **success**. Worker publish and all post-deploy checks passed, including archive indexes, required prediction/odds indexes, four D1 databases at 36/36 migrations, login smoke test and ephemeral-owner login/session flow.
- Vercel preview status remains quota-limited on its free tier; Cloudflare production deployment is independent and succeeded.

## Full upstream-source parser validation
The exact v3 date and fixture patterns were run against the full current source files (not only synthetic snippets). Recognized completed score rows:
- Czech Republic: 71
- Greece: 35
- Scotland: 42
- Switzerland: 54
- Turkey: 36

These are source-parser validation counts, not a claim that those rows have already been written into production D1.

## Production data acceptance still pending
- Last production health read immediately after deploy, before the next importer slot, remained **142/147 complete, 5 failed, 30,172 results**; cursor still showed the prior Nigeria pass at `2026-12-30T20:25:12.774Z`.
- The next scheduled OpenFootball run is expected at 20:40 UTC / 21:40 Europe/Brussels, followed by 20:55 UTC / 21:55 Europe/Brussels if the three-files-per-run cap leaves entries pending.
- The v3 one-time retry marker should requeue only the five previous parser-empty OpenFootball errors. Do not mark the archive repaired until production health confirms **147/147 complete, 0 failed**, and the imported-result counter has risen beyond 30,172.
