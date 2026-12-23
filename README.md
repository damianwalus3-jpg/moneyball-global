# MONEYBALL GLOBAL 2.0

## Independent application

MONEYBALL GLOBAL is a standalone web application. Production is hosted on the existing Cloudflare Worker; it is not a Lovable project and Vercel is not the production deployment target.

The active production application uses **Cloudflare D1** for its current authenticated data and application routes. It has four production databases:
- `main`: owner accounts, sessions, fixtures, coupon ledger and operational data
- `predictions_a` and `predictions_b`: sharded prediction history
- `odds`: provider odds snapshots and technical quote cache

The active UI uses the D1 API and D1 query layer. Keep new active routes on this path; do not bring legacy Supabase query helpers into active screens.

**Migration boundary (verified 2026-12-22):** Supabase is deliberately retained as the legacy source and rollback path. The latest public production health check reports the durable core, prediction-shard and provider-odds import markers complete (`user_data_migrated=true`, `odds_dependencies_migrated=true`, `provider_odds_migrated=true`), but explicitly keeps `production_cutover=false`. Completed import markers do not prove the final application cutover: authenticated Android end-to-end tests, owner isolation, active-route verification and rollback rehearsal remain required. Never disable, reset, drop or overwrite the existing Supabase project until those checks pass and the production cutover is explicitly approved.

## Stack

- React 19, TanStack Start and Vite
- Nitro production output on Cloudflare Workers
- Cloudflare D1: operational database, prediction shards A/B and provider odds database
- D1 password authentication with owner-scoped sessions
- Supabase Postgres and legacy query helpers retained only for source/rollback compatibility during the staged migration
- Bun for dependency management and tests

## Main workflows

- Daily fixtures from eligible geographic-European senior men's API-Football competitions, including supported domestic leagues and cups and eligible UEFA competitions. The browser uses API-Football League/Cup metadata and explicit women's, youth, reserve and development exclusions; it does not depend on a local league-name allowlist
- Prediction engine MONEYBALL GLOBAL 3.8 with explicit data coverage and missing-data reporting
- 1X2 probabilities, Double Chance derived from 1X2, and a separate Poisson goals model
- Automatic MAIN/MEGA/JACKPOT virtual coupon generation using eligible candidates with probability strictly above 65%, EV at least +3%, and fresh confirmed pre-match odds. JACKPOT specifically requires P >=75% and EV >=+5% on every leg, selects 3–20 distinct legs, and keeps combined AKO 2.80–3.00 (target 2.90).
- A separate optional daily `TADZIA` coupon: exactly three distinct European senior-men fixtures, each with model probability >65%, fresh confirmed pre-match odds and server-enforced EV >= +5%; generated only after standard daily groups and only when three additional eligible fixtures remain. No weakened fallback is permitted; if the full three-leg candidate does not pass all quote checks, no TADZIA coupon is saved.
- Result and coupon settlement. Automatic result settlement requires an exact fixture match and agreement between two independent providers. Confirmation sources include API-Football, FootyNomad, ESPN (league and global scoreboards), Highlightly, OpenLigaDB, OpenMatchday and SportScore; no single source can settle a result alone. SportScore is a free, keyless daily-fixtures and live/recent fallback, matched only by senior-men country, competition, home/away order and kickoff; the app visibly links "Powered by SportScore" as required by its developer terms. The shared free TheSportsDB key is paused after repeated HTTP 429 responses from shared Worker egress. Differing status, missing scores or conflicting scores are not settled.
- Fixed €5 virtual analytical stake for every selected pick and generated coupon; the app does not place real-money bets
- The first confirmed, unsuspended pre-match quote from any named bookmaker returned by API-Football is frozen per match/market/selection; subsequent scans reuse the locked price
- Tracking of bookmaker odds, gross potential return and settled net profit/loss when the required data is available
- CSV/JSON import, export and backup

The application must not fabricate missing xG, odds, lineups, injuries or match results. Missing data remains explicitly marked as unavailable.

## Model inputs and limits

The prediction engine can use verified match history, FootyNomad form, OpenMatchday/OpenFootball public results, ESPN public results and roster/injury endpoints for supported competitions, BeyondELO ratings, historical xG datasets (OpenPlay, StatsBomb Open Data, American Soccer Analysis), and market-derived fair probabilities from TipsAudit. These sources have different league coverage and update cadence; none is a complete global live xG or lineup feed.

- OpenPlay is a historical men's dataset with selected competitions; the current public snapshot is generated 2026-11-12 and its latest match date is 2026-08-12.
- StatsBomb Open Data contains selected historical competitions, not a current live feed.
- American Soccer Analysis covers selected North American leagues, not the European domestic schedule.
- OpenMatchday/OpenFootball primarily supply match results and form, not xG.
- FootyNomad supplies fixtures and form; ESPN roster data is not a confirmed matchday lineup.
- BeyondELO supplies team ratings, not xG.
- TipsAudit fair probabilities are market-derived inputs, not an independent xG model.
- MoviOdds currently supplies bet365 quotes; odds are distinct from model inputs.

### Global Beta shared historical archive

GLOBAL Beta has a dedicated shared-history archive populated from the OpenMatchday public CSV dataset. It is separate from owner-verified `match_results`, the coupon ledger and the settlement pipeline. The importer attempts the 2026/27 and 2025/26 season files for reviewed competitions, stores only finished senior men's scores, and keeps missing score/xG fields null. The history reader uses an exact country scope for domestic clubs and an exact approved competition plus federation-country scope for continental club competitions. It rejects rows after the target kickoff and does not create results or placeholder predictions.

The archive importer is quota-free with respect to API-Football. An on-demand GLOBAL scan prioritizes up to three competitions from its current fixture list; the existing 15-minute archive cron continues the rotating backfill. The source refreshes daily, not live, and source availability/coverage varies by competition. Check `/api/d1/health` for aggregate archive counts and the latest import timestamp.

**Source-use restriction:** OpenMatchday is for personal/research and non-commercial use with attribution. Keep this archive private to the personal MONEYBALL GLOBAL analysis workflow; do not sell access, resell or redistribute the raw feed, or present it as a commercial data service. See the [OpenMatchday README](https://github.com/oladeeayo/open-matchday#license--terms) and [data dictionary](https://github.com/oladeeayo/open-matchday/blob/master/DATA_DICTIONARY.md).

Historical xG is used only when both teams have at least three eligible xG matches from the preceding 240 days. Missing xG, lineups, injuries and odds must remain explicitly unavailable. Probability temperature scaling is disabled until a reproducible, versioned out-of-sample calibration report is available. The displayed 0–100 coverage value is a data-coverage heuristic, not statistical confidence.

Double Chance is currently calculated from the 1X2 probabilities, not trained as an independent model. Goals markets use a separate Poisson model.

## Authentication and Supabase rollback state

The active application uses D1 password authentication and D1 sessions. The owner account has a one-time activation flow at `/login`; it uses a Cloudflare-managed setup/recovery secret to establish a password. Ordinary sign-in then uses the account email and password. Never put the setup secret, password or recovery material in source code, GitHub or chat.

The existing Supabase project (`gzgeklcukrclgwbsmbsp`) remains available as legacy source/rollback during the staged migration. Some compatibility modules and historical server-side functions still reference Supabase; they are not the active data path for the migrated application routes. Keep the Supabase project and its data intact until the production diagnostics show both `production_cutover=true` and `user_data_migrated=true`, and the Android end-to-end and rollback checks pass.

Never put a Supabase service-role/secret key in browser code, Vite variables or committed files. Do not remove legacy compatibility modules merely because they are not imported by the active routes; first verify the complete import/call graph and rollback requirements.

## Local development

```sh
bun install
bun run dev
bun run test
bunx tsc --noEmit
bun run build
```

The `.github/workflows/ci.yml` workflow runs tests, Edge Function type checks, TypeScript and production build on pushes and pull requests to `main`. A successful CI run must be confirmed in GitHub Actions before release.

## Production deployment

The production target is the existing Cloudflare Worker `moneyball-global`, configured in `vite.config.ts` with Nitro's `cloudflare_module` preset. Keep the existing Worker and the existing Supabase project; do not create another app or move deployment to Vercel. A GitHub commit alone does not prove that Cloudflare has deployed it: verify the Worker deployment and the public URL separately.

## Daily European scan and immutable bookmaker odds

- The daily scan requests eligible senior men's fixtures in the project's geographic Europe scope for the Europe/Brussels calendar day, including supported domestic leagues and cups and eligible UEFA competitions. It excludes women's, youth, reserve and development fixtures.
- The API-Football Pro key is stored in browser-local storage on the user's device and sent directly from that browser to API-Football. It is never included in the POST payload to Moneyball or stored in D1. Never paste the key into chat or commit it.
- The browser fetches the complete fixture list first, then queries `/odds` without a `bookmaker` filter so API-Football can return all available bookmakers; pages are read up to the provider's 100-page client cap and partial coverage is explicitly reported. The `/odds` endpoint returns 10 results per page, retains seven days of odds history and updates approximately every three hours; actual availability varies by league, season, fixture and bookmaker. Official documentation: https://www.api-football.com/documentation-v3
- Odds are joined to fixtures by stable API-Football fixture ID first. Safe team-name and kickoff matching is only a fallback.
- Any bookmaker returned by API-Football is eligible; there is no Bwin/Unibet/Ladbrokes/Circus/betFIRST allow-list. A usable quote must contain a named bookmaker, mapped market and selection, decimal odds above 1.00, a fresh provider timestamp, pre-match phase and no suspension. The first confirmed quote is frozen for each match/market/selection; later scans do not replace the locked price.
- Each complete scan stores the exact decision quote plus up to 30 fresh alternatives for that same market/selection, including bookmaker, provider, price and timestamps. Coupon creation chooses only from this same-scan snapshot (MAIN floor 1.40; existing EV and freshness gates remain); it does not query the odds D1 cache or an odds provider again. The immutable first quote remains a separate historical audit lock.
- New predictions are created only for future fixtures in scheduled status. A stored odds lock does not bypass existing model evidence/history, probability or EV +3% approval gates. Every virtual selection/coupon uses a fixed €5 stake; the app does not place real-money bets.
- After a successful current-day scan, Moneyball automatically writes the daily virtual package without a generator button: 3 MAIN coupons (one match each), 2 MEGA coupons (three matches each), and 1 JACKPOT (combined odds 2.80–3.00), at €5 per coupon. It also checks for an existing completed same-day scan when /mecze opens and fills only missing groups, with daily idempotency and no repeated fixtures. The daily scan itself is triggered once per Brussels day when the signed-in user opens /mecze with the API-Football browser key saved; it does not execute in the background while all app sessions are closed because that key remains local to the browser. Results reconciliation runs on the Worker schedule; D1 result settlement still requires the configured independent-source agreement.

- The odds paginator no longer stops after five pages: it fetches all available pages sequentially in the same scan (maximum 100), subject to the confirmed provider daily/minute quota and existing 220 ms request pacing. Genuine provider errors or exhausted quota leave a safe resumable cursor and a partial status.
- Each match card shows form and average goals over the saved prior history, plus an expandable list of the exact last five verified team results (date, opponent, venue, score). xG is shown only where the historic row actually contains a valid value. This display uses the same pre-kickoff model snapshot and adds no provider requests.
- A real authenticated production scan with matched fixtures and fresh quotes from any named API-Football bookmaker is still required before claiming that live bookmaker import works end to end.

## Backups and migration safety

- D1 JSON backup includes operational application tables, predictions from the main database and both prediction shards, and Tracker classification audit history.
- The separate ODDS database's raw `provider_odds` technical cache is intentionally excluded from the user JSON backup. Do not describe that export as a full four-database backup.
- Restore is owner-scoped and idempotent: it adds missing IDs and does not overwrite existing records. A restore writes data only after the user explicitly imports a backup.
- Provider-odds archive migration has been verified at 219,022/219,022 rows. This does not mean all owner data is migrated or that Supabase is decommissioned.

## Coupon presentation

- Preview and history show every coupon event separately, including match, selection, model probability, accepted leg price and locked bookmaker/source when recorded.
- Coupon totals use the originally stored combined price and gross return first. If those are absent, they are calculated only when every leg has a real odds value. Missing historical prices remain unavailable; the UI must never invent `0.00` odds or returns.
- Fixed virtual stake remains €5; no real-money betting is performed.
- `TADZIA` is a separately tracked D1-only coupon type with one daily idempotency key and separate dashboard/statistics grouping. It is not a relabelled MAIN, MEGA or JACKPOT coupon. The legacy Supabase coupon writer must not be used for this type.


## Complete match analysis report (2026-12-21)

The daily scan now processes the full available odds pagination in one user-triggered run when confirmed API-Football quotas allow it (maximum 100 pages, sequential 220 ms pacing). The backend analyzes all canonical future fixtures against verified pre-kickoff history and the shared European archive. A provider quota limit or error preserves a safe continuation cursor and leaves the scan partial; it never fabricates missing odds or treats incomplete data as complete.

Each match card displays a single consolidated report: expected home/away/total goals, model method and history coverage, team form, total/home/away match counts, history-source counts, total and venue-specific goal averages, available historical xG with its real sample size, and the exact last five prior results. Missing xG, lineups, injuries, shots or odds remain unavailable.

The scan also explains the first failed market-approval gate: missing model output, insufficient history, probability at or below 65%, missing fresh confirmed prematch odds, or EV below +3%. This separates model analysis from bookmaker-price eligibility. The report uses the same stored pre-kickoff snapshot and adds no provider requests.

Release: PR #392, merge commit `1118bd52057f3bbc5f1477462d8ec900f3f40463`. PR-head CI, post-merge main CI and Cloudflare production deployment succeeded. All four D1 databases were verified at 17/17 migrations with no missing tables. The release improves completeness and transparency of analysis; it does not claim improved prediction hit rate or profitability without forward settled evidence.
