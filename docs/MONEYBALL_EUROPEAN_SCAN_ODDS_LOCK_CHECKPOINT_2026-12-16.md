# MONEYBALL — European daily scan and immutable bookmaker odds

Date: 2026-12-16 (Europe/Brussels)

## Purpose

Complete the user's requested daily Moneyball workflow: discover all matches from eligible European domestic senior men's leagues for the Brussels calendar day, run the model on future scheduled fixtures, obtain genuine Belgian bookmaker prices, approve/reject candidates, and preserve the first confirmed quote so a later scan cannot silently change the displayed price.

## Repository and branch

- Canonical repository: https://github.com/damianwalus3-jpg/moneyball-global
- Production app: existing Cloudflare Worker moneyball-global; do not move to Vercel or create a second app/database.
- Current baseline: main at 2256335af010d6ecd7700193262613a7dd1d3268.
- Active integration branch: feat/european-daily-scan-frozen-odds-20261216, created directly from current main.
- Superseded PR #109 branch feat/all-european-daily-scan-frozen-odds-20261216 was 42 commits ahead and 3 behind main; the 3 newer main commits added fixture-scope and odds-lock helper files with overlapping paths. This caused an add/add conflict / GitHub non-mergeable state. The new branch avoids that divergence and keeps the existing feature code while starting from current main.

## Implemented in this branch

1. Daily fixture universe: browser requests API-Football /fixtures?date=YYYY-MM-DD&timezone=Europe/Brussels directly and filters eligible geographic-European domestic senior men's leagues. It excludes cups, international competitions, women's competitions/teams, youth and reserve/B teams. API-Football fixture IDs are the canonical event identifiers; the map preserves Brussels local day and provider match status.
2. All-tier scope: uses shared project functions isGeographicEuropeCountry and isEligibleDomesticSeniorLeague. This is the project's existing geographic/M49 Europe boundary, not the entire UEFA association list; Turkey, Cyprus, Armenia, Azerbaijan, Georgia, Israel and Kazakhstan remain out of scope under the existing policy.
3. Odds pagination: browser requests every page of API-Football /odds up to 100 pages and reads paging.total. A response beyond the supported page limit is labelled partial; it must never be represented as a complete odds import.
4. Exact event crosswalk: odds first match the fixture by stable API-Football fixture.id; safe team-name + kickoff matching remains fallback only. Scan diagnostics show total fixtures, eligible fixtures, odds pages fetched/total, fixture-ID matches, Belgian bookmaker coverage and supported mapped markets.
5. Prediction scope: all current-day fixtures remain displayable, including live/finished, but new model picks are only created for future fixtures in status scheduled.
6. Immutable quote: the first accepted, confirmed, unsuspended pre-match quote from Bwin, Unibet, Ladbrokes, Circus or betFIRST is stored on the prediction for a particular match/market/selection with policy FIRST_CONFIRMED_PREMATCH_SNAPSHOT, capture time, lock time and raw quote ID. Future scans reuse it rather than replacing it with a newer price. Raw provider quote snapshots remain separate.
7. Coupon rules: €5 fixed stake; current probability, evidence/history and EV +3% approval gates remain unchanged. A valid lock can remain eligible after six hours, but only for a future scheduled match with the other current rules satisfied. No fabricated odds, relaxed model gates, data deletions or D1 migrations are part of this change.
8. Mobile workflow: API key stays in this browser's origin-scoped localStorage. The browser calls API-Football directly; the key is not POSTed to Moneyball or stored in D1. Once-daily auto-scan is triggered when the user opens /mecze with the key saved; it is not a background service and cannot run while all browsers are closed.

## Official provider constraints

API-Football's official documentation describes the pre-match odds endpoint as paginated at 10 results per page, with odds generally available 1–14 days before a fixture, seven-day odds history and updates about every three hours. The app must read paging.total and expose incomplete pagination. Official source: https://www.api-football.com/documentation-v3

## Verification record

- Existing main baseline verification: Moneyball CI run 49890336808 succeeded; Cloudflare production deploy run 49890336667 succeeded for commit 2256335.
- Previous PR #109 preview did not deploy: Cloudflare Workers Builds check was Failed for commit 18546b5; Vercel also returned its free daily deployments rate limit. Vercel is not the production target.
- This new branch has not yet been verified by GitHub CI or Cloudflare. Do not claim tests/build/deployment passed for this feature until the new PR's exact head SHA reports green checks.
- Live authenticated end-to-end import remains pending. Earlier user evidence showed browser API returned 100 odds fixture records but 0 matched FootyNomad's three fixtures; PR #108 fixed team matching and pre-match status filtering. The next valid check is exactly one authenticated scan on a day with upcoming eligible fixtures, using the existing saved browser key. Do not ask the user to paste the key or password into chat and do not repeatedly spend API quota.

## Acceptance criteria

- All eligible API-Football fixtures for the Brussels day are imported without silently dropping pages.
- The report shows a nonzero number of matched fixture IDs when the provider exposes odds for eligible upcoming matches.
- At least one real confirmed quote from an approved Belgian bookmaker is stored and mapped to a supported market before claiming odds import success.
- Repeated scan/test proves the stored prediction odds do not change even if the provider later returns a different price.
- New predictions never appear for live, finished, postponed, cancelled, abandoned or otherwise non-scheduled matches.
- GitHub CI (Vitest, Deno shared-scope tests, TypeScript, build, Wrangler dry-run) and the existing Cloudflare Worker production deployment pass.
- Authenticated Android /mecze scan and coupon-generation UI are checked after deployment. No claim of production readiness before this is done.

## Next actions

1. Open a PR from this clean branch to main; verify the PR compares as ahead-only and mergeable.
2. Resolve any GitHub CI or Cloudflare build errors from actual logs; do not merge on a failing check.
3. After successful deployment, user opens the authenticated /mecze screen on Android and runs a single scan on a date with upcoming eligible fixtures.
4. Verify fixture counts, exact-ID matches, approved Belgian bookmaker count, mapped quotes, lock metadata, €5 coupon calculation and repeat-scan price immutability.
5. Update this checkpoint and the project index with exact PR/commit/run IDs and actual scan metrics; do not raise any completion percentage without verified tests and production evidence.

## CI failure and repairs — 2026-12-16

- PR #111 opened from a clean branch based on main; initial branch compare showed ahead-only and mergeable. A subsequent fix ensures a postponed/rescheduled API-Football fixture is matched by its stable provider ID across dates, so its existing D1 match row, prediction history and odds lock are reused rather than duplicated.
- CI run 49894355329 on commit 5e2a5042454dd8c4a2dd7cc5317024384c07bf60 failed in the Vitest step. Result: 194/196 tests passed (26/28 files). Deno shared-scope/type checks and Python import validation steps preceding Vitest passed.
- Failure 1: the source-inventory mapper excluded Spain / Tercera Federación - Group 1 because the shared domestic-league marker included federation/federacao/federacija but not the Spanish spelling federacion. Fixed by adding federacion and extending the shared Deno source-inventory regression.
- Failure 2: src/lib/d1-api.test.ts still expected the old one-request /odds browser flow. Updated the test to model the current required sequence: /fixtures first, all /odds pages next, authenticated Moneyball POST last; it verifies the API key is present only on provider requests and absent from the Moneyball payload.
- Additional source audit found and removed a duplicate const fixtureId declaration inside importOdds that would have surfaced when TypeScript ran after tests passed.
- Latest repair commits: 2b201e609ef0242ecf5df26aba942478818e99dd (federacion scope), 22648ce820cbdd631803b36884e47d4cff11fdf8 (shared Deno regression), eee65455a7059a19a877d349e8b088e178d7cce2 (fixture-first D1 API regression), 1acc19d2e2662f0bdc6f43881abb49ebf73e3db6 (importOdds duplicate declaration removal).
- Current feature branch has 25 commits ahead and 0 behind main; PR #111 is open and mergeable, latest head is 1acc19d2e2662f0bdc6f43881abb49ebf73e3db6. There is not yet a CI run for this latest head; the next exact-head validation must pass before merge.
- Cloudflare PR preview build on commit 5e2a504 was marked Failed / Not deployed (build ID 6caed137-a17d-4767-8220-d6a546a8c8a2). Dashboard logs were not retrievable in this session. Vercel failure is only the free daily deployment cap and is not the production target.
- Do not merge or claim production readiness. CI, TypeScript, build, Wrangler dry-run, Cloudflare deploy and authenticated Android scan with real matched fixtures + Belgian quotes remain required.