# CP-GLOBAL-PROPLINE-SCHEDULED-REFRESH — 2026-12-26

## Purpose
Keep GLOBAL current bookmaker odds populated from the configured PropLine free soccer feed without requiring the Android app to stay open or a new API-Football request. EUROPA remains completely independent.

## Provider contract
- The production health endpoint confirms `PROPLINE_API_KEY` is configured.
- PropLine currently advertises 1,000 free requests/day, current soccer odds across its published league catalogue, and a five-requests/second API ceiling.
- The existing importer uses `GET /v1/sports` followed by one bulk `/sports/{key}/odds?markets=h2h&max_age=1800` request for each selected supported competition.
- The same importer is now extracted to `server/utils/d1-propline-import.ts`; the browser scan route and scheduled Worker use the same event matching, bookmaker mapping and quote persistence code.
- No historical odds are inferred from the live feed. Only actual returned provider timestamps are saved.

## Scheduled GLOBAL refresh
- New module: `server/utils/d1-global-propline-scheduler.ts`.
- Registered in `server/plugins/d1-results-scheduled.ts` on the existing UTC half-hour slots (minute 00 and 30).
- Scheduler requires exactly one active application owner, a configured PropLine key, and ready main/ODDS D1 bindings.
- Reads only that owner's future fixtures on the current Europe/Brussels calendar day.
- Reuses the canonical GLOBAL eligibility boundary: non-European/non-UEFA, senior men's, approved domestic league/major cup scope. Egypt, geographic Europe, UEFA countries, women, youth and reserve teams are excluded.
- Supported country/competition scopes are grouped and rotated in bounded batches of at most 12 leagues per half-hour slot.
- Per-slot upper bound: one `/sports` catalogue call plus at most 12 bulk odds calls.
- With 48 half-hour slots/day, the scheduled path is capped at 624 requests/day, below PropLine's advertised 1,000/day free ceiling.
- Scheduler progress is persisted under `propline_global_odds_scheduler_v1:<owner-id>`; repeat invocation for the same scheduled slot is idempotently skipped.
- Matches are mirrored into the ODDS D1 shard before their quotes are written, preserving the existing foreign-key contract.
- Quotes are stored using the existing PropLine importer and retain the actual source price timestamp, provider poll timestamp and capture timestamp.

## Files
- `server/utils/d1-propline-import.ts`
- `server/utils/d1-global-propline-scheduler.ts`
- `server/utils/d1-global-propline-scheduler.test.ts`
- `server/routes/api/d1/scan/run.post.ts`
- `server/plugins/d1-results-scheduled.ts`

## Safety boundaries
- No EUROPA route, query, scan cadence, prediction model or coupon generator is modified.
- GLOBAL coupon generation remains disabled until independent G3, G4 and G6 passes.
- No fabricated odds, no fake timestamp, no simulated coupon/settlement, and no wallet writes.
- OddsPapi historical import remains deferred until the monthly provider quota reset on 2027-01-01 UTC.

## Last confirmed production evidence before this scheduled poller
- CI, Cloudflare deploy and read-only G3 audit passed at commit `bb3256a3603dfb657339cbed67696ffca8515916`.
- G3 historical/model source rows: 1,757 verified owner fixtures; 1,054 eligible G3 targets; 313 development, 295 validation, 310 untouched holdout model forecasts.
- G3 market data: 20 complete bookmaker triplets across 2 target fixtures; validation market sample 0, holdout sample 2; gate `BLOCKED_MARKET_COMPARISON_UNAVAILABLE`.
- G4: 5 scheduled GLOBAL fixtures today, 0 fresh fixtures, 0 complete 1X2 triplets; gate `BLOCKED_NO_FRESH_GLOBAL_PREMATCH_QUOTES`.
- G6: 0 official GLOBAL coupons, 0 dual-source verified coupon results, 0 settlements; gate `G6_BLOCKED`.
- Production cutover remains false.

## Verification after this change
Do not merge until exact-head CI, TypeScript, unit tests, production build and Cloudflare dry run pass. After merge and deploy, inspect the first scheduled PropLine run and rerun G4. A G4 pass must be based on actual current provider quotes, not a successful scheduler invocation.
