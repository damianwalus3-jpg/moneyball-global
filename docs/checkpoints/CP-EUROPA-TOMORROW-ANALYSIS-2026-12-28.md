# CP-EUROPA-TOMORROW-ANALYSIS-2026-12-28

## User request
Add a safe, date-separated way to analyse tomorrow's eligible European senior men's fixtures from the authenticated Android Matches page.

## Production implementation
- PR #727 merged to `main` as `391082672106f295e1a24722ff1bbb14faee0e56`.
- Branch CI #4284: SUCCESS (1,572 tests, Edge Function type-check, D1 validation, TypeScript, build, Cron, Wrangler dry-run).
- Post-merge main CI #4285: SUCCESS.
- Cloudflare deploy #1961: SUCCESS.
- Post-deploy health: `ok=true`, `auth_crypto_ready=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds each **31/31 migrations**, zero missing tables.

## User-facing behavior
- On Mecze → Europa the user can select `Dzisiaj` or `Jutro`.
- Jutro is the next Europe/Brussels calendar day.
- The API-Football browser fixture request uses the selected date and the same eligible European geographic competitions, senior men's, competition catalogue, women's/youth/reserve/development exclusions as the normal EUROPA mode.
- Match list, latest scan and scan report reads are scoped by the selected date and scan source, so today's and tomorrow's scan reports do not overwrite or impersonate each other.

## Isolation and persistence
- Tomorrow scan source: `API-Football Europe Tomorrow + D1 Poisson`.
- Target fixture rows retain their real kickoff date; scan_runs records use the target date and unique tomorrow source.
- Browser odds pagination uses the dedicated `moneyball.apiFootball.europeTomorrowOddsCursor.v1` key, independent from today's EUROPA and GLOBAL cursors. Changing an already-saved API-Football key clears the three scope cursors.
- D1 latest-scan reads accept date and scope; match-page reads accept date and scope. The UI query cache keys also include date and scope.
- The provider key remains local in the browser. The backend accepts only the exact next Brussels day for the EUROPA tomorrow browser scope; arbitrary future dates and tomorrow GLOBAL/Worker requests are rejected.
- Daily/minute API-Football limits, pacing, cooldown handling, supported-market mapping, six-hour quote freshness, named bookmaker, mapped selection, prematch and suspended-quote validation remain enforced.
- Tomorrow reuses verified D1/shared archive history. Optional additional team-history fetching is deliberately disabled in this scan to reserve API budget for fixtures and odds.

## Coupon/finance safety
- A tomorrow scan is analysis-only. Its scan success path never invokes automatic MAIN/MEGA/JACKPOT/TADZIA coupon generation.
- No coupon rows, coupon legs, bankroll, stakes, potential returns, payouts, settlements or financial calculations were changed by this implementation.
- Today's generator and its gates remain unchanged, including 10/10 verified team-history, 55% model coverage, probability >65%, fresh confirmed prematch market/selection, EV >= +3%; JACKPOT PRIME retains 80% P and +5% EV per leg.
- GLOBAL remains today-only.
- The date-scoped Matches view and scan report are separate. The global `/statystyki` page remains a cumulative all-time statistics view; a date-filtered stats dashboard was not part of this deployment.

## Tests
- API-Football request path supports `europe_tomorrow`.
- Dedicated tomorrow odds cursor is independent from today's EUROPA cursor and is cleared on API key change.
- D1 match page and latest scan reads accept selected date and scope.
- Date/scope source filtering prevents a today's scan from blocking, relabelling or replacing tomorrow's D1 scan.
- Full branch and post-merge CI are green (1,572 tests; TypeScript/build/Wrangler passed).

## Android acceptance pending
The production implementation is deployed, but no authenticated user scan was run from the Android browser after deployment because its API-Football browser key and login session remain local to the user's device.

Next manual verification:
1. Open production Moneyball → Mecze → Europa → Jutro.
2. Confirm displayed date is tomorrow in Europe/Brussels and click `Analizuj mecze na jutro`.
3. Check fixture count, European senior men's scope, model/history coverage, fresh exact-market odds and EV diagnostics.
4. Verify the D1 `scan_runs` source is `API-Football Europe Tomorrow + D1 Poisson`, scan_date is the selected tomorrow date, matches and predictions link to that date.
5. Confirm no automatic coupon write was attempted and today's coupons/bankroll/settlements remain unchanged.

A short slate, insufficient verified archive history or missing fresh odds is a valid no-coupon outcome. Never lower analysis or coupon-quality thresholds just to force a candidate.
