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


## Full cross-layer audit addendum — 2026-12-17

### Code and CI — PR #128
- Audit branch: `fix/odds-audit-resume-dedupe-20261217`; PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/128
- The browser API-Football odds reader requests `/odds` without a bookmaker filter, stores a date-bound pagination cursor, resumes only after a partial scan, refreshes the API account quota before resuming, and clears the cursor if the API key changes.
- The D1 scan cooldown still blocks ordinary repeat scans. It now permits only a completed, same-day, partial odds scan with a real remaining page range to resume inside the cooldown; provider quota remains a hard gate.
- D1 quote identities are deterministic and include provider, fixture, bookmaker, market and selection. Repeat scans update the same quote row, while different bookmakers remain separate records.
- D1 quote loading is paginated in 2,000-row batches; it no longer truncates fresh prices at the first 2,500 rows.
- D1 diagnostics no longer restrict fresh quote counts to the old Belgian five-bookmaker allow-list.
- Manual-price validation text accepts any named bookmaker. The displayed potential return uses the current €5 virtual stake.
- Supabase Edge source no longer filters API-Football bookmakers to Bwin/Unibet/Ladbrokes/Circus/betFIRST. Provider quotes require separately valid captured, polled and provider-price timestamps; missing, future, stale, suspended, unmapped or unnamed quotes are rejected.
- Supabase provider quote upserts now include bookmaker in the conflict key. The live old unique constraint had omitted bookmaker, so otherwise two firms quoting the same fixture/market/selection could overwrite one another.
- SQL migration `20261217120000_accept_any_named_bookmaker_odds.sql` replaces that exact live constraint, aligns the provider triggers with bookmaker/timestamp changes, and protects the first valid price snapshot. It does not update prediction, coupon, result or bankroll history. No extra covering index is created while the database is above the Free quota.
- A static regression test now guards against duplicate SQL definitions/constraints, missing timestamps, wrong trigger columns and accidental large-index additions.
- CI #1861 passed for the latest branch source before this checkpoint append: tests, TypeScript, build and Wrangler dry-run all succeeded. Earlier CI #1860 failed only because the new static test used a Vitest-incompatible `import.meta.url`; the test was corrected and #1861 passed.
- The migration has not yet been applied to the live Supabase database. Supabase Edge Functions have not yet been redeployed from this branch.

### Live Supabase blocker — verified 2026-12-17
- Organization plan is Free. Current active projects include:
  - `gzgeklcukrclgwbsmbsp` (`moneyball-global.`): `pg_database_size=844,838,579` bytes, approximately 806 MB.
  - `xwrgfaarmwnguymresjy` (`moneyball-global-free`): `pg_database_size=637,957,811` bytes, approximately 608 MB.
- The official Free allowance is 500 MB database size per project. Both active project databases are above that allowance.
- API/Edge requests are returning HTTP 402 in both Edge Function and PostgREST/RPC logs. Supabase documentation says Fair Use restrictions can return 402 for projects across the restricted organization after a Free quota is continually exceeded. The exact 402 subcode was not recorded in the available logs, so database-size overage is the strongest explanation, not a proven exclusive cause.
- Do not claim that a code deployment alone fixes this. Supabase API/Edge operations must be restored by bringing usage back within the organization limits or by the owner changing the plan. No billing change and no data deletion was performed.
- The active cron schedules are still present: `moneyball-global-auto-predict-sequential` every minute; `moneyball-movi-odds-every-30m` at 06:50 and 13:50 UTC (07:50 and 14:50 Brussels in December); `moneyball-results-sync-every-10m` every five minutes. They cannot complete their Supabase work while the API surface is blocked with 402.

### Actual provider data state — verified 2026-12-17
- `public.provider_odds` contains 219,022 rows, all from `MoviOdds / bet365`.
- Latest captured quote: `2026-11-16 02:11:13.758+00`; latest price timestamp: `2026-11-16 02:09:57.439029+00`.
- Fresh, unsuspended pre-match quotes in the preceding 6 hours: 0. Preceding 24 hours: 0.
- This historical table does not prove that current API-Football imports are working and has no current multi-bookmaker sample.
- The existing Cloudflare D1 Worker health was previously verified `ok=true`, API-Football key configured, all four D1 databases ready (4/4), each at migrations 7/7. This verifies Worker/D1 readiness only; it is not proof of a real live quote import.
- The authenticated Android-phone scan remains outstanding. Do not ask the user to paste the API key into chat; it is stored locally in the browser.

### Safe next actions
1. The project owner checks the Supabase organization Usage/Billing page and resolves the 402 restriction. Do not delete history or change subscription without explicit owner approval.
2. Once Supabase requests work again, apply and verify the SQL migration, then redeploy `moneyball-predict` and `moneyball-movi-odds-sync` from the merged repository source.
3. Run one authenticated same-day scan from the phone and verify returned/accepted bookmaker names, matched fixture counts, imported quotes, all timestamps and immutable first-price behaviour.
4. Only then claim full end-to-end bookmaker import. API-Football still does not promise a price for every European match, league or market.
