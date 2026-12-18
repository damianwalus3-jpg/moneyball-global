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
