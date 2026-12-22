# Production continuation checkpoint — 2026-12-22 (after PR #482)

Repository: `damianwalus3-jpg/moneyball-global`
Branch: `main`
Latest main commit: `8bf7ab95c482dd73de60026e4210fd0b8d75e266`

## Completed changes

### PR #481 — Android D1 network diagnostics
- Merged commit: `47d5621ebce875ff39baaddea0647b199c1215b6`.
- Based on current main, not the stale/conflicting PR #335.
- Browser fetch failures now report a safe endpoint path (query string removed) plus bounded error name/message.
- Logs contain only endpoint and bounded network error metadata; no request headers, cookies, tokens, API keys or payloads.
- Added regression test for `/api/d1/matches` network rejection.
- CI run `51088666184`: SUCCESS.
- CI run `51089045247`: SUCCESS.
- Cloudflare deploy run `51089045436`: SUCCESS.

### PR #482 — Romanian Liga I result mapping
- Merged commit: `8bf7ab95c482dd73de60026e4210fd0b8d75e266`.
- Added Romania -> `rou` and top-tier ESPN league `rou.1` to the results-sync selector.
- Added regression test in `server/utils/d1-results-espn.test.ts`.
- Live ESPN verification: `rou.1` returns HTTP 200 and league metadata for Romanian Liga 1; `rom.1` returned HTTP 400. The live test date had no events, so no result data was fabricated.
- CI run `51089431843`: SUCCESS (tests, type-check, build, Worker binding dry run).
- Cloudflare deploy run `51089900043`: SUCCESS, including production D1 database/migration verification.
- Migration workflow run `51089432168`: SKIPPED (no migration required).

## Production health after deployment

Read-only production `/api/d1/health` returned:
- `ok=true`, schema ready, auth crypto ready.
- All four D1 databases ready, each 17/17 migrations, no missing tables.
- API-Football key configured and Highlightly key configured (booleans only; no secrets accessed).
- Result confirmation policy remains `dual-source-agreement-required`.

Latest visible scheduled sync record in the health response was timestamped 15:00:46Z, before PR #482 was deployed:
- 203 due matches; 171 verified results saved; status partial.
- API-Football returned a rate-limit condition for one date and entered cooldown until 15:30:46Z.
- TheSportsDB returned HTTP 429; remaining calls were skipped after rate limit.
- That old run still reported Romania/Liga I unmapped, as expected because it predated the new deployment.
- 0 predictions and 0 coupons settled in that run; pending coupon-leg diagnostics said five legs had not yet kicked off.
- Finance integrity counters were zero for missing required returns, duplicate returns, return mismatches, stake-count mismatches and bankroll-balance mismatches.
- Therefore, the Romanian mapping is merged and deployed, but its effect on a subsequent scheduled sync has not yet been confirmed. Check the next run after deployment; do not claim the unmapped counter is fixed until it is absent in a new run.

## Malta mapping research
- Live ESPN scoreboard `mlt.1` returned HTTP 200 and Maltese Premier League metadata.
- Guessed `mlt.cup` and `mla.cup` endpoints returned HTTP 400.
- Do not map Malta FA Trophy using either failed guess. Search ESPN's official league catalogue for an exact cup slug and verify HTTP 200 before adding a mapping.

## Remaining production limitations / safety gates

1. Automatic result sync still reports partial coverage when API-Football cooldown/rate limits or TheSportsDB HTTP 429 prevent independent confirmation. Keep provider cooldowns and dual-source agreement; never force unconfirmed scores into settlement.
2. Recheck a scheduled sync after PR #482 deployment to confirm Romania/Liga I is no longer listed as unmapped.
3. Improve provider mapping coverage only from exact verified competition IDs/slugs, including Malta FA Trophy if available.
4. GLOBAL remains analysis-only. No GLOBAL bookmaker odds ingestion/coupon writes/bankroll updates/settlement are enabled.
5. Genuine authenticated GLOBAL API-Football history scan is still required. Keep the key local to the user's browser; never move it to Worker, D1, GitHub, logs or chat.
6. Rerun G3 only after at least 60 eligible genuine GLOBAL history fixtures are present. G4 must prove fresh, same-snapshot prematch quote coverage. Then review G5 and implement/verify separate G6 GLOBAL settlement before enabling GLOBAL coupons.
7. Keep Supabase intact: production cutover remains false pending authenticated Android E2E, owner isolation, active-route verification and rollback rehearsal.

## Progress reporting
No project completion percentage is recalculated by this checkpoint. Do not raise a project-wide percentage without a verified denominator and acceptance evidence. Distinguish merged, CI passed, deployed, and production behavior confirmed.
