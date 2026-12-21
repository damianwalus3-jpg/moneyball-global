# CP — D1 scan resource-window overload recovery — 2026-12-20

## User-visible incident
At 22:03 Europe/Brussels, the Android `/mecze` screen showed:

`D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window. [SCAN_FAILED]`

The browser still showed the API-Football odds cursor at `34/49`. The user was told not to clear browser data or repeatedly press Continue.

Cloudflare's D1 troubleshooting documentation classifies this exact message as a CPU/memory resource-window rate limit. Large query results, frequent scans over many rows and slow queries are listed as possible causes:
https://developers.cloudflare.com/d1/observability/debug-d1/

The error class is confirmed; the incident did not provide a query trace identifying one single statement as the sole trigger. The repair therefore addresses several observed hot paths rather than claiming one unproven root statement.

## Code repair — PR #374
- PR #374: https://github.com/damianwalus3-jpg/moneyball-global/pull/374
- Merged to `main` as `7e2305184c96979abe2c3337cad8ffc06fc2ac21`.
- PR CI run `50680652262`: SUCCESS.
- Main CI run `50680809374`: SUCCESS.
- Production deploy run `50680809370`: SUCCESS.
- Worker version published after PR #374: `abf8abbc-3af1-4bab-a7c8-a4b1589c2772`. PR #375 was workflow-only; its post-merge main CI run `50681126177` and deploy run `50681126195` also succeeded. Final Worker version after that redeploy: `c5c87cf7-8e21-406a-8703-a80438957cdf`.

### D1 write pressure reduced
- Added `server/utils/d1-write-batches.ts`: bounded `db.batch()` writes (40 statements per batch), short pauses between batches, result validation, and no unsafe automatic retries after ambiguous write failures.
- API-Football provider quote writes and the OddsPapi/Bwin fallback now use bounded batches; each multi-row quote insert remains below D1's 100 bound-variable limit.
- Fixture mirrors, new fixture matches, API-Football history, independent provider forecasts, odds-lock metadata and model predictions now use the same paced batch helper.
- Existing match rows are updated only when a value changes, including the scan ID. Repeated pages no longer rewrite an unchanged fixture repeatedly.
- The separate ODDS-database fixture mirror now uses conditional upserts and avoids no-op updates.

### D1 read/query pressure reduced
- Added migration `0017_d1_scan_resource_indexes.sql` (additive indexes only):
  - matches by owner + kickoff date;
  - matches by owner + expression `substr(kickoff_at, 1, 10)`;
  - matches by owner + source;
  - latest scan by owner + date + started time;
  - verified match results by owner + status + finish time;
  - provider odds by owner + match + captured time + ID.
- The existing-match scan lookup was split into three `UNION` branches so SQLite can use the separate owner/date, owner/day-expression and owner/source indexes. The local SQLite query-plan check showed each branch using its intended index.
- The fresh-quote lookup order now matches the composite provider-odds index.
- The archive-history query starts from the country/league composite index and joins fixtures via the league/season index. The SQL syntax was exercised locally against the migration schema.
- The verified-history query no longer wraps both date columns in a single `COALESCE` filter, allowing the owner/verified/finished index to participate.

### Preserved application rules
- MAIN, MEGA and JACKPOT generation gates were not changed.
- No probability, EV, AKO, freshness or per-leg thresholds were relaxed.
- API-Football and bookmaker validation remain in force; no odds or model values are fabricated.
- Quote IDs remain stable and upserts idempotent.
- No data rows were deleted or rewritten by migration 0017; it creates indexes only.
- No real-money betting was introduced.

## Production verification
The successful Cloudflare deploy included:
- applying additive migrations to all four production D1 databases;
- tests, TypeScript, Worker build, Cron bundle check and Wrangler deployment;
- read-only archive SQL smoke tests;
- post-deploy readiness verification.

The deploy log confirmed all four production D1 databases ready with 17/17 migrations and no missing tables:
- main: ready, 17/17;
- predictions_a: ready, 17/17;
- predictions_b: ready, 17/17;
- odds: ready, 17/17.

Production EXPLAIN smoke test confirmed use of the country and fixture composite archive indexes; the indexed candidate query returned 1,046 candidates.

A separate live check of `/api/d1/health` returned `ok=true`, `schema_ready=true`, all four databases at 17/17 and no missing tables. The public `/login` page loaded and reported MONEYBALL GLOBAL 2.0.

## Workflow race repair — PR #375
The one-time D1 rescue workflow ran concurrently with the production deploy and checked the old Worker health endpoint before the new Worker was published. Its direct migration application had succeeded; the old Worker still reported 16/16 because that version's health code knew only the first 16 migrations. This did not indicate a failed schema migration; the deploy workflow subsequently verified the new 17/17 health response.

- PR #375: https://github.com/damianwalus3-jpg/moneyball-global/pull/375
- Merged as `945520fa9e5d3a6e508938986c0fabb96700c453`.
- Rescue diagnostics are now manual-only and share the production deploy concurrency group.
- The direct SQL ledger check remains strict at 17 migrations; its Worker health check accepts a consistent old 16/16 or current 17/17 response so a manual pre-deploy diagnostic does not fail merely because the currently published Worker is older.
- PR #375 CI run `50680987822`: SUCCESS.
- Post-merge main CI `50681126177`: SUCCESS. Post-merge Cloudflare deploy `50681126195`: SUCCESS. All four D1 databases again reported 17/17 migrations and no missing tables; production EXPLAIN smoke passed. Latest Worker version: `c5c87cf7-8e21-406a-8703-a80438957cdf`.

## Remaining acceptance test
Authenticated Android end-to-end testing has not been performed from this session. The user must:
1. Reload the Moneyball page normally; do not clear browser data or remove the locally saved API-Football key.
2. On `Mecze`, press `Kontynuuj pobieranie kursów` once.
3. Inspect the result and send a screenshot showing the page counter and any error/success message.

The previous local cursor was `34/49`; server-side reconciliation and rollback logic from PR #372 are retained. The next scan must prove that D1 accepts the writes and that the odds-page cursor does not skip uncommitted pages. Do not claim the overload is definitively resolved until this authenticated Android scan succeeds.

## Separate known limitations
- The live health snapshot still showed automatic results sync as `partial` and Highlightly as `blocked` because of external provider cooldowns, mapping/availability errors and a page-budget check. These are separate result-sync/provider issues, not proof that the manual scan overload fix failed.
- `production_cutover=false` remains. This repair does not declare the staged Supabase-to-D1 cutover complete.
- No claim is made that coupon hit rate, profitability or prediction accuracy improved; this change addresses D1 reliability only.


## Latest production confirmation — 2026-12-21 14:03 Europe/Brussels

- Current main commit at the latest check: `4c73fad5ff6cee05920b1558e82bc4e8e3ade6db` (`Guard coupon generation until scan is complete and select MAIN odds above floor`).
- Latest main CI run `50796758530`: SUCCESS.
- Latest Cloudflare deployment run `50796758489`: SUCCESS.
- Current production Worker version from the deploy log: `baf1b985-d995-43df-8375-4669131e4819`.
- The production deploy ran migration verification again: main, predictions_a, predictions_b and odds each ready at 17/17 migrations, no missing tables.
- Fresh live `/api/d1/health` check at 14:03 Brussels: `ok=true`, `auth_crypto_ready=true`, `schema_ready=true`; all four D1 databases returned 17/17 and no missing tables. The public `/login` page also loaded on the prior post-deploy check.
- Health reported `user_data_migrated=true` (durable core/predictions markers complete) but `production_cutover=false`. Do not describe the overall Supabase-to-D1 cutover as complete.
- Latest automatic results-sync sample was `partial`: API-Football requests skipped because shared cooldown state was unavailable, plus unmapped ESPN competitions and TheSportsDB 429s. Highlightly's most recent separate result-sync sample was `success` and saved one verified result. These are separate result-source conditions, not evidence that the manual odds scan still overloads D1.
- The authenticated Android manual scan after the overload patch is still not evidenced in this conversation. The last user-provided cursor was 34/49. The database health check does not execute the authenticated scan and cannot prove that the local cursor was reconciled or that all odds pages were imported.
- Required acceptance test remains: reload the app normally on Android, preserve the saved API-Football key and browser storage, then press `Kontynuuj pobieranie kursów` once. Inspect the returned page counter and scan status. Do not retry repeatedly or clear browser data.


## Authenticated Android acceptance — 2026-12-21 14:12 Europe/Brussels

- The user supplied a post-release /mecze scan screenshot. It completed with 9 matches and 9/9 date-odds pages, and the user-visible result did not contain D1_ERROR / overloaded. This verifies that the earlier D1 resource-window overload is no longer blocking this authenticated scan.
- Result details: 36 date-wide API-Football odds events; 2 matched eligible fixtures by ID; 1 already started/finished; 1 stale update older than six hours; 0 fresh quotes accepted. Bookmaker names were returned but not accepted because the matching quote was stale.
- This is a successful D1 runtime scan, not successful bookmaker coverage. Keep the two acceptance criteria separate.
- PR #388 subsequently introduced fixture-specific /odds?fixture={id} fallback for leagues with odds_coverage=true; it was merged and deployed as commit da7b5e8f81b317fbf578dff3fbcd6d469464ae1f, Worker 393fb220-ec99-4727-a4d5-547ec87cf2f6. Its Android runtime test remains pending.
- Final live health after PR #388: ok=true, schema_ready=true; all four D1 DBs 17/17, no missing tables.
