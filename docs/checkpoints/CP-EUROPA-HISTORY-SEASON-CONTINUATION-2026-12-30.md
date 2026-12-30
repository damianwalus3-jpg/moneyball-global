# CP — EUROPA history completion by season

Date: 2026-12-30 (Europe/Brussels)

## Scope
EUROPA only. GLOBAL, existing coupons, bankroll, settlements and stored odds were not changed by the history-completion feature.

## Production implementation
- PR #791 merged to `main` as `5a2beafcaae7ab1c830059673e578d87e53d36da`.
- The browser-side API-Football history path requests up to 99 recent fixtures per team. If filtering leaves fewer than ten verified senior European results, it queries prior seasons with `/fixtures?team={teamId}&season={year}&from=2025-01-01`, starting from the previous season and checking provider season years down to 2024. API-Football season values are the starting year (so `2024` is 2024/25); both the API `from` parameter and local validation exclude every fixture before 2025-01-01.
- API-Football's official Fixtures documentation lists both `team` and `season` as supported query parameters: https://www.api-football.com/documentation-v3.
- History rows are merged per team by provider fixture ID; the request path validates exact team identity, matching country, European geography, finished FT/AET/PEN status, integer scores, competition scope, and excludes women's/youth/reserve teams.
- EUROPA history uses a separate browser cache namespace v4. The v4 namespace deliberately invalidates v3 terminal-short entries, since the old code could mark 7/10 complete before checking API season 2024/25. Partial progress stores the next season cursor; subsequent scans resume from that cursor instead of re-fetching `last=99`.
- A terminal short sample (fewer than ten results after all permitted seasons were checked) is cached for one hour, allowing it to be rechecked sooner. A full sample is cached for twelve hours.
- `teams_requested` reports unique teams attempted; `requests_made` reports actual API calls including season fallbacks. All calls use the same verified daily/minute quota and reserve budget for bookmaker odds.
- The Matches screen's automatic EUROPA scan requests history when the option is enabled and an API-Football key is saved locally. If work remains, a same-day continuation marker schedules another attempt in a later 15-minute window while the authenticated page is open.

## Quality gates preserved
- Ten distinct verified matches per team.
- Model coverage at least 55%.
- Calibrated probability above 65%.
- Fresh confirmed prematch quote for the exact market/selection.
- EV at least +3%; existing fixed virtual stake €5.
- No pre-2025 match history is used. The Europe-only paired holdout check rejected widening the production match-date window to include 2024; that strict cutoff remains 2025-01-01. The API season label `2024` is queried only to recover fixtures in 2025 (for example January–May 2025 in the 2024/25 season).

## Production verification
- PR #791: Moneyball CI run `52729000262` SUCCESS.
- Production Cloudflare deploy run `52729485432` SUCCESS.
- Main-branch Moneyball CI run `52729485500` SUCCESS.
- GLOBAL production prematch G4 audit run `52729485526` SUCCESS.
- Deployment verification: all four production D1 databases and 34/34 migrations; archive, results, odds and pending-prediction indexes; backend password-login smoke test; ephemeral-owner login/session end-to-end test.

## Continuation regression
- PR #794 adds an end-to-end transport test for a quota-interrupted history batch.
- The test seeds one team with 7/10 results and a saved next-season cursor plus a legacy v3 cache incorrectly marked complete at 7/10; it verifies v4 ignores that stale record, the first scan consumes only the quota left after the odds reserve, then resumes from season 2025 and season 2024. It does not repeat `last=99` or season 2026, deduplicates a repeated fixture ID, accepts a fixture from May 2025 returned under API season 2024, rejects fixtures dated in 2024, and reaches ten unique results.
- Latest verified PR #794 CI: run `52731708125` SUCCESS; 144 test files and 1,690 tests PASS; typecheck, build, Cron handler validation and Wrangler dry-run PASS.

## Operational boundary
The production code and CI are verified, but a real live candidate count has not been independently observed from the user's Android browser. The API-Football key is stored locally in that browser and is not accessible through the repository or deployment checks. The first authenticated EUROPA scan with that local key and the history option enabled must populate/continue the live history; report 10/10 readiness only from that scan's D1 history and eligibility diagnostics.

## Data safety
No coupon, stake, bankroll, settlement, frozen odds or prediction history was rewritten by this feature. No probability, EV, odds-floor or coupon-shape gate was lowered.