# CP — European league season archive (2026-12-18)

## Purpose
Create a durable, shared archive in Cloudflare D1 so Moneyball can reuse European domestic senior men's league history without searching the web on every analysis.

## Scope
- Archive seasons beginning in 2024 through the current Brussels calendar year.
- Include European domestic leagues classified by API-Football as `League`, across supported senior tiers.
- Exclude cups, UEFA/international competitions, women's competitions, youth and reserve teams using the repository's shared eligibility helpers.
- The archive is global in D1 (not owner-scoped), so signed-in devices share the same history.

## Stored data
- Provider league/season catalogue and coverage metadata.
- All available fixtures, match status, kickoff, teams, scores (including halftime, fulltime, extra-time and penalty fields), venue and referee.
- Historical table rows where API-Football provides them: rank, points, goal difference, played/won/drawn/lost, goals for/against, form and group.
- Provider fixture IDs and composite season/team keys make writes idempotent.
- Data unsupported by the provider is labelled explicitly; the importer does not invent missing results or standings.

## Import and API budget guard
- Owner-authenticated button in the Matches screen enqueues the archive.
- Cloudflare Cron runs hourly at `5 * * * *`.
- One catalogue request maximum per scheduled run; up to four total provider requests per run.
- Hard maximum: 96 API-Football requests/day for this archive job, not counting other Moneyball workflows.
- Current seasons are eligible for a daily refresh; completed historical seasons are retained and not repeatedly downloaded.
- Failed provider calls use bounded retry backoff. Repeated pages safely upsert existing fixture and standings IDs.
- The archive is not fetched on each page load; the screen reads the shared D1 status endpoint.

## Implementation
- Migration: `cloudflare/migrations/0011_european_season_archive.sql`
- Importer/parser: `server/utils/d1-european-season-archive.ts`
- Tests: `server/utils/d1-european-season-archive.test.ts`
- Authenticated API: `server/routes/api/d1/european-archive/`
- Cron hook: `server/plugins/d1-results-scheduled.ts`
- UI: `src/routes/_authenticated/mecze.tsx`
- Status query polling: every 5 minutes while the screen is active.
- Production D1 health now expects migration 0011 and the archive tables.

## Verification state at checkpoint
- Code changes are on branch `feature/european-season-archive-2024-2026`.
- Pull request and CI validation are still pending at the time this checkpoint was written.
- No production migration/deploy has been claimed.
- No archive rows have been imported yet; after the change is merged/deployed, a user must select **Utwórz archiwum** in Moneyball to enqueue the initial import.
- Successful production data ingestion still depends on the configured server-side API-Football key or protected relay being usable from the Cloudflare Worker. A provider/network rate-limit response is recorded as an error and retried after backoff.

## Important boundaries
This archive does not delete or alter coupon history, bankroll entries, prediction history, live scans, bookmaker odds or settlement data. It is a separate dataset intended for future season and team analysis.
