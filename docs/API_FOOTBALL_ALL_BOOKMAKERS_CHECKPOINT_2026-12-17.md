# API-Football all-bookmaker odds checkpoint — 2026-12-17

## User decision

The user explicitly confirmed that odds do not need to come from Bwin or any specific Belgian operator. Any bookmaker returned by API-Football is acceptable. Keep the bookmaker's exact displayed name with every quote.

## Diagnosis

- Production evidence recorded in `docs/ODDSPAPI_BWIN_BE_CLOUDFLARE_2026-12-17.md`: API-Football Pro was active and had substantial quota remaining; Bwin, Unibet and Ladbrokes existed in the bookmaker catalogue, but the scan's individual requests for those three brands returned zero fixtures.
- The previous browser implementation queried only five hard-coded bookmaker brands by ID. It could not discover prices supplied by any other operator.
- The backend, frozen-odds resolver, prediction evidence gate and coupon-price gate also used a hard-coded Belgian-bookmaker allow-list. Merely broadening the API request would therefore not have been sufficient.
- Official API-Football documentation makes the `bookmaker` parameter optional on `/odds`, documents pagination at 10 events per page, a seven-day odds history and an indicative update cadence of approximately three hours. Actual availability varies by league, season, fixture and bookmaker: https://www.api-football.com/documentation-v3

## Changes on this branch

Branch: `fix/accept-all-api-football-bookmakers-20261217`

- Browser scan now calls `/odds?date=...&timezone=Europe/Brussels&page=N` without a `bookmaker` filter, collecting all bookmaker groups returned on each page. It respects the account quota, per-minute allowance and 100-page client cap, and reports partial pagination.
- The odds importer accepts every bookmaker group with a non-empty bookmaker name; it no longer restricts prices to Bwin, Unibet, Ladbrokes, Circus or betFIRST.
- The generic quote validator accepts any named bookmaker but still rejects unnamed/unknown bookmaker identity, invalid decimal odds, unmapped markets, fair-market feeds, stale/future timestamps, suspended quotes and in-play prices.
- Frozen-prediction validation and coupon eligibility use the same any-bookmaker rule. The first valid price remains locked and is not overwritten by later scans.
- The Matches screen and scan diagnostics now report all available/accepted bookmakers rather than “Belgian” or “target” bookmakers.
- OddsPapi is no longer queried as the primary source. It remains an optional fallback only when API-Football has saved zero usable quotes and an OddsPapi secret is already configured. No new paid API or key is required.
- README updated with the new policy and endpoint behavior.
- Regression tests updated for Bet365/Pinnacle acceptance, bookmaker-neutral freshness comparison, locked quotes, browser all-bookmaker retrieval and coupon gates.

## Commits

- `85c4b51b6d18478107feed7f5106a01076dc69ff` — generic quote validation.
- `cb1f73ba2f03e85ef8db5543a53ac68110b57404` — generic quote validation tests.
- `a48a3b1a5453b8dd1280a69e0bd7e905d95ccdea` — all-bookmaker browser odds query.
- `c004c8ee5b68b1fca2a7adc6deb7b1add7b64f14` — any-bookmaker importer and diagnostics.
- `4d7383bd6e3af018e2d5ae757e5034628a6b0cdb` — API-Football primary, OddsPapi fallback-only flow.
- `849718c4f202f8d5fefab80201957637f8609d16` — scan-result types.
- `988b318b9bd2ba1ffad1c84e236e4bd5ea1369d1` — Polish UI labels and all-bookmaker diagnostics.
- `6087ea4f07681acd7f339423d009cfa0fb2aaf28` — browser scan test for any bookmaker.
- `906affde8168e92f5c57493062605442bbcc6a45` — quota/cache tests for one all-bookmaker request.
- `e2250ea772514c83e4a04810759befe6e699e27b` — frozen odds validation for any bookmaker.
- `c7ccff856b711efc0f2f7a0987579167f849372c` — frozen odds regression tests.
- `083c2f061b281734d43b7f9be2fe99c995ef9e33` — D1 client transport test.
- `e89a1dfefc15a70c1f7e656211637941740106b9` — coupon price gate for any named bookmaker.
- `50ba1ee1173712cf66a0aa35685a379ce9d72658` — domain quote and manual-promotion tests.
- `da41a972a1b1b2a41df5b1850af25b0cfd3ae52d` — README policy update.

## Post-merge and production verification — 2026-12-17

- PR #127 was merged into `main`: https://github.com/damianwalus3-jpg/moneyball-global/pull/127
- Merge commit: `ad58834db339e942338b42bede10be65d0cf97f8`.
- PR CI run #1831 passed; the follow-up run #1832 on the corrected commit also passed.
- Main CI run #1833 passed on the merge commit, including Deno tests, the complete Vitest suite, TypeScript, production build and Wrangler dry-run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/49991934148
- Cloudflare deployment #1269 passed: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/49991934168
- The deployment's production health verification returned:
  - `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, `oddspapi_key_configured=false`, `schema_ready=true`.
  - Backend: `cloudflare-d1-free-shards`, region `WEUR`.
  - All four production D1 databases (`main`, `predictions_a`, `predictions_b`, `odds`) returned `ready=true`, migrations `7/7`, and `missing_tables=[]`.
  - `production_cutover=false` and `user_data_migrated=false`; no production cutover or historical-data migration occurred.
- The API-Football browser scan, backend importer, frozen-odds validation, prediction evidence gate and coupon gate now accept any named bookmaker. OddsPapi is only an optional fallback, and its key remains unconfigured in production. No additional paid provider is required for the new primary path.

## Still outstanding — one real in-app scan

- A production health check proves the Worker and its four D1 databases are ready; it does not prove which bookmaker prices API-Football supplies for the user's fixtures that day.
- The remaining validation is one authenticated scan from the existing MONEYBALL app on the user's phone, with the API-Football key already saved locally in that browser. Do not ask the user to paste the key into chat.
- The scan report should show all-bookmaker pagination, nonzero matched event rows, the names of accepted bookmakers and saved quote counts. Confirm that at least one non-Bwin quote (when API-Football returns one for that date) appears with its source and timestamp, is locked as the first confirmed pre-match price and can pass coupon eligibility.
- Do not repeatedly rescan just to chase a different price; the first valid price is intentionally immutable.
- API-Football coverage still varies by competition, fixture, market and bookmaker. Never claim that every European match will have a price.
- The Supabase SQL migration in this change aligns legacy Supabase validation functions, but the Cloudflare deployment workflow does not automatically apply Supabase migrations. Do not claim it has been applied to the live Supabase database.
- No historical match, prediction, coupon, result or bankroll rows were rewritten. No existing production D1 schema migration was added.
