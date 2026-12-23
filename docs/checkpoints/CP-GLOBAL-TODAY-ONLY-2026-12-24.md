# GLOBAL — today-only worldwide fixture window

Date: 2026-12-24 (Europe/Brussels)
Branch: `fix/global-today-only-worldwide-scan-20261224`

## Scope change
- GLOBAL now uses exactly one calendar day: the current `Europe/Brussels` date.
- API-Football browser requests use `/fixtures?date=YYYY-MM-DD&timezone=Europe/Brussels`; no `from`/`to` range is requested.
- GLOBAL's FootyNomad fallback, server-side fixture lookup, persisted-match mapping, frontend candidate filter, domain coupon candidate validation and coupon-write validation share `GLOBAL_FIXTURE_WINDOW_DAYS=1` / the same Brussels-day helper.
- EUROPA's independent competition geography, one-day scan, candidate filters and coupon namespace are unchanged.
- GLOBAL still excludes geographic Europe (including UEFA scope), women, youth, reserves/B teams, friendlies, national teams and competitions outside the approved global senior tier/catalog scope.

## G4 alignment
- The production G4 SQL narrows kickoff retrieval to a bounded UTC neighborhood around now; the report code then checks the exact `Europe/Brussels` calendar day to avoid UTC/DST boundary mistakes.
- G4 output reports `global_scheduled_fixtures_today` and `horizon_days=1`; tomorrow's fixtures are explicitly excluded.
- Quote freshness, named bookmaker, mapped market/selection, pre-match, unsuspended and same-provider/bookmaker 1X2 triplet checks remain unchanged.

## Settlement safety
- This change does not truncate result-sync or active-coupon settlement lookbacks. A coupon created today remains a durable obligation to reconcile after today's calendar date.
- The GLOBAL production coupon gate remains closed until G3 owner-verified chronological validation, G4 fresh production odds and G6 Android/settlement evidence pass independently. No coupon safety threshold or EV rule is lowered.

## Tests updated
- `src/lib/time-window.test.ts`: one-day Brussels calendar behavior, including UTC/local date boundary.
- `src/lib/api-football-browser.test.ts`: same-day provider date request for GLOBAL.
- `src/lib/d1-api.test.ts`: authenticated GLOBAL browser path uses `date=` and has no `from`/`to`.
- `src/lib/domain.test.ts`: tomorrow's GLOBAL prediction is not coupon eligible.
- `scripts/d1/global-prematch-odds-audit.test.ts`: same-day G4 fixtures count; next-day matches do not.

## Remaining production proof
- Full CI, TypeScript, build and Cloudflare Worker dry-run must pass for the exact PR head; post-merge Cloudflare deployment must pass.
- After deployment, one authenticated Android GLOBAL scan is still required to write current fixtures and real same-day provider odds to the production databases.
- G3, G4 and G6 remain independent production acceptance gates. A green CI/deploy does not itself mean a GLOBAL coupon has been generated or settled.