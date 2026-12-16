# MONEYBALL — European daily scan and immutable bookmaker odds

Date: 2026-12-16 (Europe/Brussels)

## Current deployed baseline
- Repository: https://github.com/damianwalus3-jpg/moneyball-global
- Production branch: main
- Production commit: 314f78e10f19eb9adbe418fadc376d4514b823a1
- Production Worker: https://moneyball-global.damianwalus3.workers.dev
- Worker Version ID: 7b538bfc-71e0-424a-9e04-f6810f241bfa
- Production target remains Cloudflare Workers. Keep the existing app and databases; do not use Vercel as a production target or create another project.

## Functionality now in main
1. Daily fixture scan of all eligible geographic-European domestic senior men's leagues (not only the top two), in the Europe/Brussels day.
2. Excludes domestic cups, international competitions, women, youth and reserve/B teams. Spanish Tercera Federación now matches the shared domestic league marker.
3. Authenticated browser calls API-Football directly using the key stored locally on the user's device; key is not POSTed to Moneyball or stored in D1.
4. Full fixture retrieval comes before odds retrieval. `/odds` pagination is followed up to 100 pages and incomplete coverage is reported as partial.
5. API-Football fixture IDs are canonical for event matching; conservative team-name and kickoff matching remains fallback only.
6. All current-day fixtures may be displayed, but new predictions are created only for future matches with `scheduled` status.
7. First confirmed, unsuspended pre-match price from Bwin, Unibet, Ladbrokes, Circus or betFIRST is locked per match/market/selection. Repeated scans do not replace it; raw provider snapshots remain separate.
8. Model evidence/history and probability gates are preserved, EV +3% remains mandatory, and every virtual coupon/selection uses €5. The app does not place real-money bets.
9. Daily auto-scan is triggered when the signed-in user opens `/mecze` with the local API key saved; it is not a background task while all browsers are closed.

## Verified CI and deployment
- Moneyball CI run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/49894746827 — SUCCESS.
- Test suite: 196/196 Vitest tests passed (28/28 files). Deno shared-scope tests and Supabase Edge Function type-check, TypeScript, build and Wrangler dry-run passed.
- Cloudflare deployment run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/49894746971 — SUCCESS.
- Worker health after deployment: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, `schema_ready=true`.
- All four production D1 databases (main, predictions_a, predictions_b, odds) were ready; each had 7/7 migrations and no missing tables.
- The health check explicitly reported `production_cutover=false` and `user_data_migrated=false`; no user-data migration or production cutover is claimed.

## Important remaining operational proof
- No fresh authenticated browser scan after this release has yet been confirmed. The Worker health endpoint reports the backend fallback transport as `direct`; a user scan from `/mecze` should identify the browser transport.
- On a day with future eligible fixtures, run exactly one authenticated scan from Android `/mecze` using the already-saved local API-Football Pro key. Do not paste the key in chat and do not repeat scans if the provider rate-limits.
- Acceptance metrics: eligible fixtures, exact fixture-ID matches, approved Belgian bookmakers, mapped quotes, fresh confirmed Belgian quotes, and a repeated-scan check proving the stored locked odds stay unchanged.

## Follow-up fix under review
- Current follow-up branch: fix/rescheduled-fixture-stable-id-20261216. It widens existing-match lookup to all prior `API-Football` records, not only today's rows, so a rescheduled fixture with the same provider ID updates the original match row instead of creating a duplicate and splitting history/odds lock.
- Follow-up branch was created from current deployed main. The code patch is one SQL predicate change; it has not yet been merged or deployed. It must pass the exact-head CI and deployment checks first.

## API-Football odds endpoint constraints
- API-Football documents odds pagination at 10 results per page; odds are commonly available 1–14 days before fixtures, retain a seven-day history and refresh roughly every three hours. Official docs: https://www.api-football.com/documentation-v3.
- The UI must show partial page coverage when the 100-page maximum is reached; it must not claim completeness beyond that limit.
