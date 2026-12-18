# CP — OpenFootball public historical archive import

Date: 2026-12-18 (Europe/Brussels)

## Goal

Add a free historical-results source that can run directly from the existing Cloudflare Worker. It must not depend on API-Football, a proxy, a new server, or the user's home internet. Imported records must be visible to both signed-in phones through the existing shared D1 database.

## Implementation branch

- Branch: `feature/openfootball-free-archive-import`
- Base: current `main` at `8beb9512b9bc8f312f7413e25e9cb2187f9d8f98`
- Draft PR is not yet opened at the time of this checkpoint.
- Production `main` has not been changed.
- No production D1 import has been started by this branch.

## Sources and scope

- OpenFootball `football.json` is the primary public historical source for this importer.
- The explicit catalogue currently covers selected European men's domestic league files from seasons 2024/25, 2025/26 and the available 2026/27 files. Coverage is partial and is not represented as a complete Europe-wide dataset.
- OpenMatchday remains a separate supplementary current-season/results source in the existing result-confirmation pipeline. It is not being bulk-imported as a historical training source by this change; its non-commercial terms and data attribution must remain respected.
- Neither public source is an xG, lineup, injury or bookmaker-odds feed.

## Runtime design

- Cloudflare Cron: `35 * * * *` runs the OpenFootball importer independently of the existing API-Football archive Cron at `5 * * * *`.
- At most three OpenFootball season files are attempted per scheduled run.
- A durable cursor is stored in the existing `moneyball_import_state` table under dataset `openfootball_archive_v1`; the file queue rotates across seasons instead of restarting at the first file.
- Direct HTTPS requests originate from the Cloudflare Worker to the public raw GitHub endpoint. No API key, proxy, relay, or device-network route is used.
- Existing D1 archive tables remain the shared read-only history store. A new additive migration 0013 adds `archive_source` to `mb_european_archive_seasons`.
- API-Football queue selection, current-season refresh and manual retry are now scoped to `archive_source='API-Football'`. OpenFootball rows are tagged `OpenFootball`, so providers cannot pick up each other's work.
- Stable negative safe-integer IDs isolate OpenFootball fixture and league identifiers from positive API-Football IDs.
- Date-only OpenFootball matches are stored at 00:00 UTC. This intentionally prevents same-day results from leaking into pre-match history when the true kickoff time is unavailable.
- The D1 history reader and chronological backtest now accept non-zero negative archive IDs. Cross-source duplicate fixtures are ignored by matching ordered teams, domestic country and UTC calendar date (or a close kickoff match), preventing duplicate weighting.

## Quality and safety guards

- Only complete, validated full-time scores are imported.
- Invalid calendar dates, incomplete scores, impossible scores, women/youth/reserve sides are rejected.
- Stable IDs and D1 upserts make repeated imports idempotent.
- Failed files receive bounded retry delays; existing rows are not deleted.
- API-Football archive tables and provider retry actions remain isolated from OpenFootball status.
- Predictions, coupon history, coupon legs, odds snapshots, settlement state and bankroll rows are not modified by the importer.
- The prediction thresholds, Poisson formula, odds lock and coupon rules are unchanged.
- The archive backtest is read-only and retains strict chronological cutoff rules.

## Files

- `server/utils/d1-openfootball-archive.ts`
- `server/utils/d1-openfootball-archive.test.ts`
- `server/plugins/d1-results-scheduled.ts`
- `cloudflare/migrations/0013_european_archive_source_isolation.sql`
- `server/utils/d1-european-season-archive.ts`
- `server/routes/api/d1/european-archive/start.post.ts`
- `server/routes/api/d1/european-archive/status.get.ts`
- `server/routes/api/d1/health.get.ts`
- `server/utils/d1-european-archive-history.ts`
- `server/utils/d1-poisson-archive-backtest.ts`
- `src/lib/d1-api.ts`
- `src/routes/_authenticated/mecze.tsx`
- `wrangler.jsonc`
- `scripts/verify-cloudflare-cron-bundle.mjs`
- `.github/workflows/deploy-cloudflare.yml`

## Verification state

- Source parser and queue-rotation tests were added/expanded.
- European archive history tests now cover negative OpenFootball IDs and same-day cross-source duplicate protection.
- Chronological backtest tests now exercise a negative fixture and league ID.
- Worker bundle verification now requires the OpenFootball Cron trigger and scheduled handler markers.
- D1 health readiness and production deploy verification now require migration 0013 (13 migrations per database).
- No GitHub Actions run has been observed for this branch yet.
- Current combined status only shows a Vercel build-rate-limit failure; Vercel is not the production deployment target.
- TypeScript, unit tests, production build, Wrangler dry-run and Cloudflare deployment are therefore **not yet verified** for this branch.
- No real OpenFootball season file has yet been confirmed imported into production D1.

## Next release gates

1. Run the full Moneyball unit test suite, TypeScript check, production build, Cron bundle verification and Wrangler dry-run.
2. Confirm all four D1 databases apply migration 0013 additively and report 13/13 migrations with no missing tables.
3. Deploy the existing Worker only after code validation passes.
4. Sign in on both Android phones and verify archive status, cursor progression, imported row counts and same-day historical cutoff.
5. Run the read-only chronological Poisson backtest and inspect sample size/metrics before making any claim that forecast quality improved.


## Addendum — verification update (2026-12-18)

### Latest code state
- PR #293 remains **draft**, open, and not merged.
- Latest head: `4d8f1a8dc19f73e572d00da3f115e6173ac851e4`.
- Branch is 38 commits ahead of `main`, 0 behind at this checkpoint.
- Cloudflare reports the latest branch preview as deployed for the above commit. The production Worker and production D1 were not modified by the PR.

### Bugs found and fixed after the initial green build
- Fixed `ensureSeasonParents`: the shared `mb_european_archive_catalog` table has no `archive_source` column. The provider marker now applies only to `mb_european_archive_seasons`.
- Added an integration-style scheduled-batch test that fails if the catalog insert tries to write `archive_source`, and verifies a complete fake D1 import path.
- Date-only results are now timestamped at `23:59:59.999Z`, not midnight. This prevents a match result with no trustworthy kickoff instant from entering any same-day pre-match history.
- Removed the Türkiye file from the import list to keep the catalogue consistent with the app's strict geographic-Europe scope.

### Latest automated verification
- Moneyball CI run #2484: **SUCCESS**.
- Vitest: **68 test files, 566 tests passed, 0 failed**.
- Supabase Edge Function checks: PASS.
- TypeScript: PASS.
- Production build: PASS.
- Generated Cron bundle verification: PASS, including `35 * * * *` OpenFootball handler.
- Wrangler Cloudflare Worker bindings dry-run: PASS.
- Vercel's daily deployment limit still blocks Vercel previews, but the project's Cloudflare PR preview deployment succeeded.

### Real public-source checks
- Inspected the real OpenFootball `2024-25/at.1.json` payload; its `matches`, ISO date, team names and `score.ft/score.ht` structures match the parser assumptions.
- Fetched all eight selected 2026/27 files (Germany, England tiers 1–2, Spain, France, Italy, Netherlands, Portugal): all were available and valid JSON.
- These eight current-season files contained 2,916 match entries, of which 441 already had complete full-time score pairs at the time checked. This is a raw-source snapshot, not an imported D1 count.

### Preview/runtime limitation
- The deployed PR preview's public `/api/d1/health` endpoint returned HTTP 503 on read-only GET.
- The response body was not available from the fetch result, so the exact reason (preview binding availability vs. schema readiness) is **not yet confirmed**.
- No migration 0013 was applied to production and no OpenFootball file was imported into production D1. Do not treat preview deployment as proof of production readiness.
- A separate preview D1 database/binding or a controlled post-merge migration and health check is still required before enabling the importer against live data.

### Remaining release gates
1. Establish an isolated preview D1 binding (or document why the preview cannot be isolated) before testing any write path against a live database.
2. Verify migration 0013 against all four D1 databases and health response 13/13, with no missing tables.
3. Run a small controlled import and verify row counts, source tags, cursor advancement, idempotency and same-day backtest exclusion.
4. Sign in on both Android phones and confirm the same archive totals are visible.
5. Run the read-only chronological Poisson backtest and inspect sample size, calibration and paired metrics before claiming prediction improvement.
6. Only then consider moving PR #293 out of draft and deploying production.



### Full season-file inventory and Cloudflare Preview isolation
- Verified every configured historical file path for seasons 2024/25 and 2025/26: **38/38 files returned valid JSON with a matches array; no missing paths (404)**.
- The eight configured 2026/27 files were also fetched and parsed successfully.
- The Preview's HTTP 503 is consistent with the current Wrangler configuration: `"previews": {}` defines no Preview D1 bindings. Cloudflare Previews do not inherit production bindings/settings; D1 must be explicitly bound under `previews.d1_databases`.
- Do **not** solve this by putting production `database_id` values into the Preview block: previews using the same D1 database ID share rows and schema changes with production.
- Cloudflare also documents that Cron Triggers do not invoke a Preview's `scheduled()` handler. Scheduled importer behavior must be validated by the unit/integration harness or a documented Preview-specific workaround, not by waiting for a Preview Cron.
- Safest next step is to provision isolated staging D1 resources and bind only those IDs in `previews.d1_databases`. No staging database was created and no production D1 binding was changed during this work.

