# CP-EUROPA-TOMORROW-ANALYSIS-2026-12-28

## User request
Add a separate analysis mode for European fixtures on the next day, without mixing them into today's scan or daily coupons.

## Diagnosis
The browser-side API-Football fixture reader already accepted a requested date, but the D1 scan handler rejected browser payloads whose date was not the current Brussels date. The Matches and latest-scan reads were date-implicit, and browser odds pagination shared today's EUROPA cursor. This prevented a clean next-day analysis workflow.

## Implementation
- PR #727 merged to main as commit `391082672106f295e1a24722ff1bbb14faee0e56`.
- Added authenticated Matches page date switch: `Dzisiaj` / `Jutro`.
- The client computes tomorrow from the Europe/Brussels calendar day and passes that exact target date to the fixture loader, D1 scan call and date-specific match/latest-scan queries.
- Server accepts browser EUROPA tomorrow only when date equals next Brussels day. Worker/GLOBAL modes remain today-only.
- Separate D1 scan source: `API-Football Europe Tomorrow + D1 Poisson`.
- Added scope-specific latest scan lookup and match-page latest scan reporting.
- Added separate local API-Football odds cursor: `moneyball.apiFootball.europeTomorrowOddsCursor.v1`.
- Reuses existing Europe competition/team filters, Poisson analysis, verified archived D1 history, exact market mapping, fresh quote validation, probability and EV gates.
- The selected scan report is rendered only when its date and scope match the current view.

## Coupon, data and security boundaries
- `tomorrow_analysis_only=true` identifies this scan.
- Client success handling explicitly does not invoke daily MAIN/MEGA/JACKPOT/TADZIA coupon generation for tomorrow.
- Automatic coupon-evidence refresh and daily scan/history continuation are disabled in tomorrow view.
- No today's coupon, bankroll, stake, payout or settlement rows are changed.
- GLOBAL scan behavior remains today-only.
- API-Football key stays in browser-local storage; CI and server source never access it.
- Daily/minute API budgets, pacing, cooldowns and supported-market freshness requirements remain in place.
- Supplemental team-history fetching is disabled for this first tomorrow implementation to prioritize fixture/odds discovery; saved verified D1/archive history is reused. Underfilled history remains a hard eligibility blocker.

## Tests and deployment
- Branch CI #4284: SUCCESS — 1,572 tests passed across 131 test files; Edge type-check, TypeScript, app build, Cron validation and Wrangler dry-run all passed.
- Post-merge CI #4285: SUCCESS.
- Cloudflare deployment #1961: SUCCESS.
- Public Worker health after deployment: `ok=true`, `auth_crypto_ready=true`, `schema_ready=true`.
- All four D1 databases have 31/31 migrations and no missing tables.

## Android acceptance
The feature is deployed, but the first authenticated tomorrow scan has not been triggered by CI because the user's API-Football key remains local to the signed-in browser. The user must:
1. Open the production Moneyball app and sign in.
2. Go to Mecze, keep EUROPA selected, choose Jutro.
3. Confirm date `2026-12-29` and press `Analizuj mecze na jutro`.
4. Verify the match list/report is scoped to tomorrow and no coupon was written.

Do not claim a match count, quote coverage, or successful fixture-level analysis until that authenticated browser scan and D1 read-back are confirmed. If no qualifying matches/prices exist, report the actual blockers; do not lower eligibility thresholds.
