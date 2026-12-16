# MONEYBALL — European daily scan and immutable bookmaker odds

Date: 2026-12-16 (Europe/Brussels)

## Current deployed baseline
- Repository: https://github.com/damianwalus3-jpg/moneyball-global
- Production branch: main
- Production commit: 314f78e10f19eb9adbe418fadc376d4514b823a1
- Production Worker: https://moneyball-global.damianwalus3.workers.dev
- Worker Version ID: e9f97cac-1a8c-41ae-8764-d806c74c8215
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
- Moneyball CI run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/49901346354 — SUCCESS.
- Test suite: 203/203 Vitest tests passed (30/30 files). Deno shared-scope tests and Supabase Edge Function type-check, TypeScript, build and Wrangler dry-run passed.
- Cloudflare deployment run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/49901346405 — SUCCESS.
- Worker health after deployment: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, `schema_ready=true`.
- All four production D1 databases (main, predictions_a, predictions_b, odds) were ready; each had 7/7 migrations and no missing tables.
- The health check explicitly reported `production_cutover=false` and `user_data_migrated=false`; no user-data migration or production cutover is claimed.

## Important remaining operational proof
- No fresh authenticated browser scan after this release has yet been confirmed. The Worker health endpoint reports the backend fallback transport as `direct`; a user scan from `/mecze` should identify the browser transport.
- On a day with future eligible fixtures, run exactly one authenticated scan from Android `/mecze` using the already-saved local API-Football Pro key. Do not paste the key in chat and do not repeat scans if the provider rate-limits.
- Acceptance metrics: eligible fixtures, exact fixture-ID matches, approved Belgian bookmakers, mapped quotes, fresh confirmed Belgian quotes, and a repeated-scan check proving the stored locked odds stay unchanged.

## Follow-up fix merged and deployed
- PR #113: https://github.com/damianwalus3-jpg/moneyball-global/pull/113 — merged by squash as commit `42845f91a095c629ac0748de4ae23a0234e9feec`.
- Existing-match lookup now also loads the user's previous `API-Football` rows across calendar dates. When a provider postpones/reschedules a fixture but keeps its stable fixture ID, `saveMatches` updates the original internal match row; the prediction history and odds lock remain linked instead of creating a duplicate.
- Exact-head PR CI run `49895342357`: SUCCESS; 196/196 tests, Deno shared scope, TypeScript, build and Wrangler dry-run all passed.
- Post-merge main CI run `49895636725`: SUCCESS; 199/199 Vitest tests across 29/29 files, shared scope, Deno Edge type-check, TypeScript, build and Wrangler dry-run all passed.
- Post-merge Cloudflare deployment run `49895636305`: SUCCESS. Worker version `17953b73-840c-40b6-8179-707045f8834a` is live on the existing production Worker.
- The deployment health check returned `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, and `api_football_key_configured=true`. All four D1 databases were ready with 7/7 migrations and no missing tables. The health endpoint still correctly reports `production_cutover=false` and `user_data_migrated=false`.

## API-Football odds endpoint constraints
- API-Football documents odds pagination at 10 results per page; odds are commonly available 1–14 days before fixtures, retain a seven-day history and refresh roughly every three hours. Official docs: https://www.api-football.com/documentation-v3.
- The UI must show partial page coverage when the 100-page maximum is reached; it must not claim completeness beyond that limit.

## Final deployment update — 2026-12-16 20:22 Europe/Brussels

- Current production main commit: 42845f91a095c629ac0748de4ae23a0234e9feec.
- PR #110 (full European daily scan + first-confirmed odds lock) merged as 314f78e10f19eb9adbe418fadc376d4514b823a1; its CI completed with all 196 tests, Deno shared-scope/Edge Function checks, TypeScript, build and Wrangler dry-run passing. Deploy run 49894746971 succeeded.
- PR #114 merged as 7edef6b6ed91980f973ca162f86a1ac751830c60. It fixes the same-day auto-scan version gate: when today's existing record is still from legacy FootyNomad + D1 Poisson, opening /mecze triggers the new API-Football Europe + D1 Poisson scan once. The new source is then recognized and not automatically repeated again that day. It has passing CI (run 49895403173).
- Follow-up commit 42845f91a095c629ac0748de4ae23a0234e9feec widens the existing match lookup so API-Football fixture rows are considered even when their previous Brussels kickoff_date is different. A postponed/rescheduled fixture with the same stable API fixture ID therefore updates its original row rather than creating a duplicate and splitting history/locked odds. It also updates README and the European scan checkpoint.
- Latest main CI run 49895636725: SUCCESS. Latest Cloudflare deployment run 49895636305: SUCCESS, including verification of all four production D1 databases, each 7/7 migrations, no missing tables.
- Live production /api/d1/health: ok=true, auth_crypto_ready=true, api_football_key_configured=true, schema ready, all four databases ready 7/7 migrations, no missing tables. The API key remains in browser localStorage and is not sent to Moneyball/D1. Health reports api_football_transport=direct only for Worker fallback; the actual scan initiated in Android browser reports browser.
- No D1 migrations, destructive data changes, paid services or new infrastructure were introduced. D1 still reports production_cutover=false and user_data_migrated=false.
- Production acceptance is still pending: the user has not yet run the new full-European scan after this release. The previous same-day scan was legacy FootyNomad, so after reloading the authenticated /mecze page with the already-saved local key, the version gate now triggers one new full API-Football scan for the Brussels day. Verify api_football_fixture_source=API-Football, api_football_transport=browser, eligible fixture count, odds pages, exact ID matches, Belgian bookmaker coverage and fresh quotes. Do not claim bookmaker end-to-end success until fresh confirmed quotes are actually imported.


## 2026-12-16 — PR #115: fixture coverage and coupon display

- PR #115: https://github.com/damianwalus3-jpg/moneyball-global/pull/115 — merged as `0e775a9e9ffb56bde06ca702d8e954139cd3a2f9`.
- Why the user saw only 4 matches: API-Football already identifies a competition's format via `league.type`, but the app also required a hand-maintained keyword in the local competition name. That second allowlist could reject legitimate lower-tier senior men's leagues with less familiar/local names. The new API-specific gate accepts `league.type=League` within the established geographic UN M49 Europe country set, while keeping explicit exclusions for cups, international/friendly competitions, women's, youth, reserve/B teams and non-European countries. The stricter name-based helper remains for non-API sources; OpenMatchday tiers remain separately constrained.
- The scan report now separates raw provider fixture count (`api_football_fixtures_total`), the number that pass the European league filter (`api_football_fixtures_eligible`), and the derived excluded count. This is the diagnostic needed to determine whether a future low fixture count comes from the API response or from our filter. Do not promise a specific match count without a real scan.
- Coupon preview and history now render each event separately, with match, selected outcome, model probability, leg odds, and a locked-price/bookmaker label when recorded. Summary shows €5 stake, combined odds and gross return; net profit is shown when calculable.
- Coupon display uses immutable stored coupon odds/return first. If those are unavailable it derives totals only from a complete set of real leg prices. Missing prices remain unavailable (`—`) and are not represented as artificial `0.00` values. Historical zero stake remains as stored and is not rewritten.
- Added `src/lib/coupon-display.ts` and regression tests for missing prices, full three-leg calculations, stored immutable odds and incomplete legs.
- PR #115 exact-head CI run `49901116742`: SUCCESS. Vitest: 203/203 tests across 30/30 files. Deno geographic/all-tier scope and Edge Function checks, TypeScript, build and Wrangler dry-run all passed.
- Post-merge main CI run `49901346354`: SUCCESS. Vitest 203/203, 30/30 files; Deno tests/checks, TypeScript, build and Wrangler dry-run all passed.
- Post-merge Cloudflare deployment run `49901346405`: SUCCESS. Worker version `e9f97cac-1a8c-41ae-8764-d806c74c8215` is live at https://moneyball-global.damianwalus3.workers.dev. Health returned `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`; all four D1 databases were ready with 7/7 migrations and no missing tables.
- The unrelated Vercel free-deployment-cap failure is not a production failure; the product deploys on Cloudflare. Do not use Vercel as a production target.
- Remaining operational proof: the user still needs one fresh manual scan from Android `/mecze` after reloading the newly deployed app. The report should show raw API fixtures, accepted Europe fixtures, excluded fixtures, odds page coverage, exact fixture-ID matches, Belgian bookmaker coverage and fresh quotes. Do not ask for the API key in chat. The saved browser-local key remains on the device. If a scan cooldown is active, wait for the cooldown rather than repeatedly consuming API quota.
- Production commit: `0e775a9e9ffb56bde06ca702d8e954139cd3a2f9`; Worker version: `e9f97cac-1a8c-41ae-8764-d806c74c8215`.