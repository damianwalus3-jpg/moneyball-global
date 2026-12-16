# MONEYBALL GLOBAL — Cloudflare D1 rescue backend checkpoint

Date: 2026-12-16 (Europe/Brussels)

## Goal

Build a parallel backend for MONEYBALL GLOBAL 2.0 on the already-existing Cloudflare D1 database. The purpose is to remove the app's dependency on the currently restricted Supabase HTTP APIs without losing owner-scoped records, coupon history or bankroll history.

## Confirmed infrastructure

- Existing production frontend remains on the Cloudflare Worker `moneyball-global`.
- Existing D1 database: `moneyball-global-db`, binding `DB`, region `WEUR` (Western Europe).
- D1 database ID is configured in `wrangler.jsonc`; it was created on 2026-11-15.
- Before schema expansion, D1 was practically empty (249,856 bytes; zero reads/writes recorded over the preceding 24 hours).
- Existing Postgres database size is approximately 803 MB.
- Supabase is currently returning HTTP 402 with `exceed_egress_quota`; the original database and data have not been deleted or altered.

## D1 schema migrations

The following migrations are present in `cloudflare/migrations` and were validated locally and applied remotely by the D1 rescue diagnostics workflow:

1. `0001_initial.sql` — app users/sessions, matches, predictions, coupons, legs, results, odds snapshots, bankroll, provider and feed tables.
2. `0002_moneyball_tracker_scan_state.sql` — Tracker categories/aliases/audit, Jackpot entries, prediction scan cursor/lease state, provider cache and missing compatibility columns.
3. `0003_d1_auth_rate_limits.sql` — hashed-IP/identity buckets for throttling owner activation and password login attempts.

Workflow:
- Run #1 / #2 confirmed the D1 database, applied the initial schema, and verified the expected tables.
- Run #3 applied the Tracker, Jackpot and scan-state additions.
- Run #4 applied D1 authentication attempt rate limits.
- Latest recorded successful D1 schema workflow: run #4, success.

## Parallel API currently in this branch

Nitro server routes are being added to the existing Worker with D1 bound as `env.DB`:

- `GET /api/d1/health` — read-only schema readiness; exposes no personal records.
- `POST /api/d1/auth/setup` — one-time owner activation. Requires a Worker secret named `MONEYBALL_OWNER_SETUP_CODE`; only the first owner can be initialized. If an imported owner row already exists with an empty password hash, the existing UUID is retained.
- `POST /api/d1/auth/login` — PBKDF2-SHA256 password verification and a 30-day HttpOnly/Secure/SameSite=Lax session cookie.
- `GET /api/d1/auth/me` and `POST /api/d1/auth/logout`.
- Owner-scoped reads: `GET /api/d1/dashboard`, `/api/d1/matches`, `/api/d1/coupons`, `/api/d1/bankroll`, `/api/d1/history`.

Password setup/login attempts use a D1 rate-limit table. The D1 API does not expose a public data-write endpoint. No Supabase service-role key is used.

## Important: not yet a production replacement

- No user or historical business rows have been imported to D1 yet.
- No frontend route has been switched from Supabase to D1.
- The current Supabase RLS policies and data remain unchanged.
- The D1 owner setup secret has not been configured.
- The old Supabase database remains the source of truth and rollback copy until data counts, checksums, coupon/leg relationships, results and bankroll balances match after migration.

Do not attempt the D1 owner setup before the import has preserved the original owner UUID. If the account is created early with a new UUID, historical `owner_id` links would not line up.

## Data migration plan

1. Obtain a consistent read-only export of required public tables from the original PostgreSQL database using a private database connection / backup route; do not use the restricted REST API.
2. Preserve the existing Supabase owner UUID in `app_users.id` and in all `owner_id` columns.
3. Import core rows in dependency order: user, scan runs, matches, predictions, coupons, coupon legs, results, odds snapshots, bankroll, Tracker, Jackpot, provider/feed/cache tables.
4. Compare per-table row counts, source UUIDs and finance/leg integrity against the PostgreSQL source before cutover.
5. The D1 free quota is 100,000 rows written/day, so batch the import across days if it exceeds the daily limit. Its 5 GB storage allowance is larger than the current 803 MB Postgres database, but actual imported size must be measured.
6. Only after matching row counts and a successful Android end-to-end check should the app UI be switched to D1. Keep the Supabase backend intact for rollback.

## Owner action that will eventually be needed

Before the first one-time D1 owner activation (after import), set a long random secret as the Worker variable `MONEYBALL_OWNER_SETUP_CODE` in Cloudflare Dashboard → Workers & Pages → `moneyball-global` → Settings → Variables and Secrets. Do not commit the value to GitHub. Once the owner password/session has been initialized, remove or rotate this setup secret.

## Current branch

`feat/cloudflare-d1-backend-rescue-20261216`

This branch is additive and is not the production branch. The current Supabase-backed app continues to run as before, subject to the external Supabase quota restriction.

## Update — migration tooling and safety checks

### Latest D1 schema
The existing D1 rescue database now has five remote migrations applied successfully:
- `0001_initial.sql` — initial app, match, prediction, coupon, result and finance schema.
- `0002_moneyball_tracker_scan_state.sql` — Tracker, Jackpot and scan/provider state.
- `0003_d1_auth_rate_limits.sql` — hashed-IP and identity rate-limit buckets.
- `0004_preserve_nullable_historical_odds.sql` — keeps the eight source odds_snapshot rows with NULL odds as NULL (never coerces to 0).
- `0005_durable_data_import_state.sql` — durable cursor/state for large multi-day provider-odds import.

D1 rescue diagnostics run #6 completed successfully after migration 0005.

### Read-only source integrity audit
The production PostgreSQL audit confirmed:
- exactly one distinct owner UUID across business tables, with one matching Supabase Auth user;
- no orphaned predictions, coupon legs, results, odds snapshots, bankroll coupon links, market-data links, provider odds links, Tracker aliases, scan-run references or Jackpot coupon links;
- no duplicate `(owner_id, match_id)` result rows;
- 8 existing odds_snapshots rows have NULL odds; migration 0004 preserves those NULLs;
- coupon target_legs currently uses only 1 and 3, which matches the D1 constraint.

### Export and import workflow now exists
- `scripts/test_supabase_db_connection.py` — read-only test of the PostgreSQL Session Pooler URL. It outputs no connection secret.
- `scripts/export_supabase_to_d1.py` — read-only streaming PostgreSQL export. It does not update or delete any source data, and it never exports Supabase password hashes or active auth sessions.
- `scripts/check_d1_import.py` — compares source row-count expectations to destination D1 counts.
- `scripts/read_d1_import_state.py` — reads the durable D1 provider-odds cursor and blocks the provider stage until core import is marked complete.
- `.github/workflows/d1-data-migration.yml` — manual workflow with phases `diagnose`, `core` and `provider_odds`. Actual writes require the explicit `confirm_import=true` input.

The core phase writes in foreign-key order and has a 90,000-row pre-import ceiling. Current source row counts indicate roughly 72,219 core records including the owner row, below the D1 Free daily 100,000 row-write quota. The separate `provider_odds` table has approximately 219,022 records; it is split into UUID-keyset batches of up to 40,000 rows. The last verified cursor is stored in D1, so retries are idempotent and do not rely on OFFSET pages.

### Required owner action before any source export
Add a GitHub Actions repository secret named `SUPABASE_DB_URL` using the PostgreSQL **Session Pooler** connection string from Supabase Dashboard → Connect. Do not paste the connection string or password into chat, issues, or commits.

First run the workflow in `diagnose` mode only. That makes a read-only connection and samples source row counts. It does not export or write records.

Only after diagnosis succeeds should the `core` phase be run with `confirm_import=true`. The D1 import is idempotent and verifies counts before saving the core-complete marker. Provider-odds imports can then run in separate batches on separate days.

### Current cutover boundary
- No business records have been imported to D1 yet.
- The Supabase PostgreSQL database remains untouched and is still the source of truth.
- D1 owner setup is deliberately disabled until the original owner row is imported. It can only initialize that existing UUID; it cannot create a new UUID.
- The worker setup secret `MONEYBALL_OWNER_SETUP_CODE` is still not set and must only be configured after successful data import.

## Update — four-database free-plan sharding (2026-12-16)

### Why a single D1 database is not sufficient
Cloudflare D1 Free permits at most 500 MB per database, 10 databases per account and 5 GB of total D1 storage. The production PostgreSQL audit measured approximately 490 MB for the predictions table including indexes and 192 MB for provider_odds. Other selected operational tables sum to about 17 MB before SQLite indexes and row overhead. A one-database import would therefore exceed the single-database Free limit.

### Four D1 databases now exist in Western Europe
- Main operational DB: `moneyball-global-db` — `DB` binding — existing database, WEUR.
- Prediction archive A: `moneyball-predictions-a-db` — `PREDICTIONS_A` binding — WEUR.
- Prediction archive B: `moneyball-predictions-b-db` — `PREDICTIONS_B` binding — WEUR.
- Provider odds: `moneyball-provider-odds-db` — `ODDS` binding — WEUR.

The three new databases were first created in ENAM by the hosted runner, verified to have no application tables, deleted while empty, and recreated with Wrangler `--location=weur`. The D1 inventory contained only the existing main database plus these three shards (4 of 10 Free database slots).

Database IDs:
- main: `8447edd3-df6e-45b6-b8b6-0dba21e6ed14`
- predictions A: `8f88fdda-f25c-4ff6-af96-687af782305f`
- predictions B: `559c43f9-d025-4271-8cbb-9f696bf03446`
- provider odds: `01606389-06ef-4481-904e-dd8b99acd7f5`

### Schema status
Workflow run #8, `MONEYBALL D1 free-shard diagnostics`, completed successfully. It validated and applied migrations `0001` through `0005` to all four remote D1 databases, verified all five migration rows in each database, and confirmed the existing production Worker could still access its original main DB. The new bindings and stricter four-database health endpoint are in the current feature branch and are not yet deployed to production.

### Data partition rules
- Main DB keeps the owner row, scan runs, all matches, coupons, coupon legs, results, odds snapshots, bankroll transactions, Tracker, Jackpot and all other operational/source tables.
- Main DB keeps only predictions referenced by a coupon leg or odds snapshot. The audit found 24 unique referenced prediction IDs, all from coupon legs; odds snapshots currently reference zero predictions. This preserves existing D1 foreign keys and coupon history.
- The remaining prediction records are partitioned by the first hexadecimal character of their UUID: even nibbles (`0,2,4,6,8,a,c,e`) go to `PREDICTIONS_A`; odd nibbles (`1,3,5,7,9,b,d,f`) go to `PREDICTIONS_B`.
- Each prediction archive copies the existing owner row, all scan runs and all matches, preserving the original UUID foreign-key targets.
- All 219,022 provider-odds rows go to the `ODDS` database, with the original user and match rows copied first. Import uses stable UUID keyset batches of 20,000 rows and a durable cursor.
- New API reads merge main + A + B prediction history with de-duplication and one stable `(created_at, id)` cursor. Dashboard prediction counts sum the same three stores. Provider odds and match results have separate owner-scoped read endpoints.

### Updated API
- `GET /api/d1/health` now verifies the four bindings and all five migration markers.
- `GET /api/d1/history` merges all three prediction stores.
- `GET /api/d1/dashboard` sums today's predictions from main and both archive shards.
- `GET /api/d1/provider-odds?matchId=...` reads the ODDS shard after checking the owner's session and the match's owner.
- `GET /api/d1/results` reads owner-scoped verified and settled match results.
- Existing owner-only auth, coupons, bankroll and matches routes remain on the main DB.

### Import workflow phases
`d1-data-migration.yml` now offers `diagnose`, `core`, `predictions_a`, `predictions_b` and `provider_odds`. Every write phase requires `confirm_import=true`. Archive and odds phases are blocked until the main/core marker is verified. Per-shard markers make retries idempotent and avoid repeating already completed imports. The provider-odds phase writes a 20,000-row UUID batch and saves its cursor only after destination row counts pass.

### Verified source references
- The D1 database source audit found no orphaned prediction, coupon-leg, result, odds snapshot, bankroll-coupon, match-market, match-result-source, provider-odds, Tracker-alias or scan-run references.
- The main core DB retains the referenced prediction rows required by coupon legs and odds snapshots.
- The eight historical odds snapshot rows with NULL `odds` are preserved by migration `0004`; they are not coerced to zero.

### Current cutover boundary
- No business data has been imported into any D1 shard yet.
- The Supabase PostgreSQL database remains untouched and is still the source of truth.
- The current main production app still uses the original Supabase client; no frontend route has been switched.
- The new four-shard API, aggregation helpers, and migration exporter are on `feat/d1-free-sharding-20261216`, pending CI and review.
- The export will not run until `SUPABASE_DB_URL` is supplied as a private GitHub Actions secret and the read-only diagnosis succeeds. Supabase Free has been returning `402 exceed_egress_quota`; a direct PostgreSQL connection or Supavisor still consumes Supabase egress, so no export bypass is assumed.
- Do not initialize D1 owner login before the imported `app_users` row is present; setup only updates that original UUID.

## Update — bounded SQL import and verification hardening

- The PostgreSQL exporter now emits numbered SQL files of at most 250 rows per file (`*.part0001.sql`, `*.part0002.sql`, etc.). This prevents large history tables from being sent as one massive `wrangler d1 execute --file` request.
- Each generated `INSERT OR IGNORE` is split dynamically by UTF-8 byte length and capped at 92,000 bytes, below D1's 100,000-byte SQL statement limit. A single record over the safety limit aborts the export; the exporter does not truncate text or silently omit that record.
- Provider odds continue in 20,000-row UUID-keyset batches; each batch is itself split into 250-row SQL files. The cursor is saved only after all parts in the batch import and row-count plus foreign-key checks succeed.
- D1 destination row-count verification now emits one `SELECT` per table rather than one compound `UNION ALL`, avoiding D1's five-term compound-SELECT limit. The checker reads all result sets and compares every table with the source manifest.
- Core, prediction-shard and provider-odds import steps now iterate the numbered parts in stable lexical order. Every file remains safe to replay because rows are inserted with `INSERT OR IGNORE`.
- Added `scripts/test_d1_export_sql_chunks.py`: it exports 610 synthetic rows into three files, checks every statement under the 92 KB safety bound, replays all parts into SQLite, replays them a second time to prove idempotency, and confirms that oversized single rows are rejected.
- CI run #1603 completed successfully on this branch: the D1 chunk/export regression, application tests, TypeScript and build all passed. The regression proves 610 rows are preserved after import and retry.

### Current validation and deployment state
- PR #83 is merged into `main` at commit `9ea59698c4100016629ca78317861f9509d8ab3a`.
- Production Cloudflare Worker deployment run #1137 completed successfully (GitHub Actions run ID `49767489009`).
- The production Worker health response confirmed `schema_ready: true` for all four WEUR databases, each with all five migrations applied and no missing required tables before migration 0006 was added.
- The corresponding main-branch Moneyball CI run #1607 completed successfully. Wrangler dry-run confirmed all four bindings in the generated Worker package.
- The separate Cloudflare GitHub App preview check had reported failure on earlier PR commits. Its private build log was not inspected because the browser session was unavailable; however, the actual main-branch production deploy and the four-database production health check both succeeded.
- **No business data has been imported yet.** The original Supabase database remains untouched and is still the source of truth. The response explicitly reported `production_cutover: false` and `user_data_migrated: false`.
- The production frontend still uses Supabase; the new D1 API is deployed in parallel but has not taken over user traffic.
- The Supabase organization remains on Free and the project remains `ACTIVE_HEALTHY`; the earlier `402 exceed_egress_quota` service restriction has not been confirmed as lifted.

### Next required migration step
- A repository secret named `SUPABASE_DB_URL` must be configured using the Supabase PostgreSQL Session Pooler URI (or direct PostgreSQL URI if direct connectivity is available). Keep it in GitHub Actions secrets only; never paste credentials into chat or commits.
- Run the D1 migration workflow in `diagnose` mode first. This is read-only and tests PostgreSQL connectivity without exporting data.
- If diagnosis succeeds, run `core` with `confirm_import=true`; then import `predictions_a`, `predictions_b` and `provider_odds` in separate resumable stages.
- If the direct database connection still fails because the Supabase service restriction applies, stop the export. Do not assume the PostgreSQL connection or Supavisor bypasses the egress quota.
- Only after every destination count and `PRAGMA foreign_key_check` passes may the D1 owner login be activated or frontend traffic be moved.

### Measured prediction shard distribution
A fresh read-only source query grouped the actual 51,862 prediction rows by UUID parity after retaining every prediction referenced by coupon legs or odds snapshots:
- Main DB: 24 foreign-key dependency predictions (~182 KB row payload).
- Prediction shard A: 25,971 rows (~165 MB row payload).
- Prediction shard B: 25,867 rows (~164 MB row payload).
This confirms the UUID rule produces a balanced split on the current source dataset and preserves all 24 referenced predictions in the operational database.

## Update — preserve the production project work log

A complete read-only inventory of every `public` base table was taken before the first export. All non-empty business/system tables are included in the staged D1 export. The inventory found 10 rows in `project_work_log`, a deployment/test-history ledger not present in the initial D1 schema. It is now explicitly included rather than silently omitted.

### New D1 migration 0006
- `cloudflare/migrations/0006_preserve_project_work_log.sql` creates the D1 `project_work_log` table, preserving the original integer IDs, task keys/titles, status, summaries, commit SHAs, deployment references, blockers and timestamps.
- PostgreSQL `changed_files` arrays and `test_results` JSONB objects are serialized as JSON text in D1; no list/object structure is flattened into an opaque summary.
- The source indexes on `(created_at DESC)` and `(task_key, created_at DESC)` are recreated in D1.
- The core exporter now includes all 10 source work-log rows in its foreign-key-independent operational dataset.
- The production readiness endpoint now requires `project_work_log` on the main D1 database and requires all six migration markers on each of the four databases.
- The D1 diagnostics workflow applies migrations 0001–0006 to all four WEUR databases and verifies the six markers before the deployment health gate can pass.

### Empty source tables deliberately not exported
The inventory also confirmed zero rows in the retired `mb3_*` tables, `moneyball_password_recovery`, `moneyball_tracker_source_audit`, and `moneyball_jackpot_entries`. No rows from those empty tables are being dropped. Password recovery data is not exported by design; even if records appear later, the old recovery tokens must not be copied as active credentials.

### Updated source row counts
- Main operational core with the project work log included: approximately 20.4k records before export, including the owner row and the 24 prediction rows retained for foreign-key dependencies.
- Prediction history remains split: 25,971 rows to A, 25,867 to B, and 24 coupon/odds-linked rows in main.
- Provider odds: 219,022 rows to ODDS, in 20k-record cursor batches.

### Current state of this 0006 change
- Migration 0006 and exporter inclusion are prepared on branch `fix/d1-preserve-project-work-log-20261216`.
- The four production D1 databases currently have migrations 0001–0005 and pass readiness. Migration 0006 must pass its deployment diagnostic before the health endpoint can expect it.
- No business rows have been exported or imported. Supabase remains intact and remains the source of truth.

## Latest validated state — 2026-12-16 (authoritative)

This section is the current state of the rescue. It supersedes earlier lines in this checkpoint that referred to an unmerged feature branch or only five D1 migrations.

### Production deployment and schema
- PR #83 (four-shard architecture) and PR #85 (project work-log preservation) are both merged into `main`.
- Current main commit: `7ced4608326ca9058c3f0bdd722a6266891ff0f6`.
- Production Cloudflare Worker deploy #1138 completed successfully (run ID `49769207056`).
- Main Moneyball CI #1612 completed successfully (run ID `49769207046`), including 116 Vitest tests, D1 exporter syntax checks, the 610-row SQLite chunk/retry regression, TypeScript, build and Wrangler dry-run.
- D1 diagnostics #11 completed successfully (run ID `49769206937`).
- The production endpoint `/api/d1/health` returned `ok=true`, `schema_ready=true`, `region=WEUR` for all four databases. Each database had 6/6 migration markers and no missing required tables:
  - `moneyball-global-db` — main operational tables plus `project_work_log`.
  - `moneyball-predictions-a-db` — historical prediction shard A.
  - `moneyball-predictions-b-db` — historical prediction shard B.
  - `moneyball-provider-odds-db` — provider quote history.

### Migration and retry safety
- Migrations `0001` through `0006` are applied and verified on all four production D1 databases.
- Each SQL export is split into numbered files (maximum 250 rows per part); each individual `INSERT OR IGNORE` is capped at 92,000 UTF-8 bytes including its terminator.
- The importer verifies source-to-D1 row counts and runs `PRAGMA foreign_key_check` before saving each durable completion marker.
- Provider odds can be resumed from a stored UUID cursor; an interrupted run does not require re-exporting previously verified batches.
- Core, archive and odds imports are separate manual phases; archive and odds phases require the verified core marker. Every data-writing phase requires `confirm_import=true`.

### Remaining blocker — source database access
- No business rows have yet been copied into D1. The original Supabase PostgreSQL database remains untouched and is still the source of truth.
- The production frontend still uses Supabase; it has not been switched to D1. The parallel D1 API is deployed, but the full app cutover has not happened.
- The Supabase organization remains on Free and the project is `ACTIVE_HEALTHY`; the prior `402 exceed_egress_quota` restriction has not been confirmed as lifted.
- The only required owner-side prerequisite for the read-only export is a GitHub Actions repository secret named `SUPABASE_DB_URL`, set to the Supabase PostgreSQL Session Pooler connection URI (or direct PostgreSQL URI if direct connectivity is available). Keep it in GitHub Secrets only; never paste credentials into chat, issues or commits.
- On Android: open the GitHub repository `damianwalus3-jpg/moneyball-global` → Settings → Secrets and variables → Actions → New repository secret. Use the exact name `SUPABASE_DB_URL` and paste the PostgreSQL Session Pooler URI from Supabase Dashboard → Project → Connect. Save it.
- After that secret is saved, run the GitHub Actions workflow `MONEYBALL Supabase to free D1 shards migration` in `diagnose` mode first. This tests a read-only PostgreSQL connection. It does not export or write any records.
- If the connection is still rejected by Supabase's egress restriction, stop. A Session Pooler connection is not assumed to bypass the service quota. The source must first become accessible again, or the owner must restore service/upgrade the plan.
- If diagnosis succeeds, run `core` with `confirm_import=true`, then `predictions_a`, `predictions_b` and `provider_odds` in separate stages. Wait for every row-count and foreign-key verification to pass.
- Only after the original owner UUID is imported should `MONEYBALL_OWNER_SETUP_CODE` be set in Cloudflare and the one-time D1 owner login initialized. The user must set a new D1 password; old Supabase password hashes/sessions are intentionally not migrated.
- Do not switch any frontend routes until the data import, owner login, coupon/leg relationships, results, odds and bankroll totals are all reconciled and an Android end-to-end check succeeds.

## Update — current main after PRs #87–#90 (2026-12-16, Europe/Brussels)

This section supersedes the earlier "Latest validated state" commit reference above.

### Current repository and release
- Production branch: `main`.
- Application code state audited immediately before the checkpoint-only documentation update: `5249cee5646f8049d5bf5f49fb553c2f8f1d9461` — PR #90, merged 2026-12-16 10:28:10 UTC.
- The first checkpoint update was committed on `main` as `d6fb28cce481ad45379f3d865178d5f2145bd969`; it changed documentation only and did not alter application code.
- Latest Moneyball CI run: #1626, GitHub Actions run ID `49775178116`, completed successfully.
- Latest Cloudflare deployment: #1143, GitHub Actions run ID `49775178381`, completed successfully after the current main commit.
- PR #87 — `4e7719b696ed6e24d7d601b24cc2380e9b22e827`: atomic D1 coupon creation, cancellation and finance reconciliation; migration 0007; idempotency receipts; owner validation; €4 fixed analytical stake; regression tests.
- PR #88 — `54beb0a7e740782429287339e367313e7d4f75f1`: production diagnostics now require exactly 7/7 migrations on all four shards, all shards ready, no missing tables, and explicitly require `production_cutover=false` and `user_data_migrated=false`.
- PR #89 — `d4c3e9a6cd216a8673ced3462afb7a0ce61a84f5`: owner-scoped D1 coupon-page read API, scan/latest read API, shard aggregation, typed browser API client and regression tests.
- PR #90 — current main commit: added isolated React Query query entries/cache keys for D1 coupon-page and latest-scan reads. The existing active page intentionally remains on Supabase.
- D1 diagnostics workflow run #14 (`49773303209`) completed successfully after the exact 7/7 health gate was introduced.

### What is now implemented and deployed
- Four existing WEUR D1 databases and migration markers 0001–0007.
- D1 health gate checks all four bindings and exact 7/7 migration readiness.
- Parallel D1 owner authentication/session endpoints and owner-scoped match, result, dashboard, history, coupon and bankroll reads.
- Three-shard prediction history merge and isolated coupon-page read path.
- Atomic coupon create/cancel/reconcile APIs, idempotent request receipts and transactional bankroll ledger rules.
- Current Worker deploy #1143 and current main CI #1626 are successful.
- No production cutover has been performed. The live application frontend remains Supabase-backed.

### Remaining blocker — source data access; no user records migrated
- No business records have been imported to any D1 shard. Supabase remains the untouched source of truth and rollback copy.
- The latest checkpoint still records the Supabase organization-level `402 exceed_egress_quota` restriction. A direct PostgreSQL or Session Pooler connection must not be assumed to bypass that restriction.
- The required owner-side prerequisite remains a GitHub Actions repository secret named `SUPABASE_DB_URL`, containing the Supabase PostgreSQL Session Pooler connection URI (or a direct PostgreSQL URI only when direct connectivity is available). Set it only in GitHub repository Settings → Secrets and variables → Actions. Never send the URI/password in chat, issues or commits.
- The current migration workflow is `.github/workflows/d1-data-migration.yml`, with phases `diagnose`, `core`, `predictions_a`, `predictions_b` and `provider_odds`. Start with `diagnose`; it performs a read-only connectivity test and writes no user data.
- If diagnosis returns 402 or another Supabase service restriction, stop data export/import and restore source access first. Do not initialize a new D1 owner or switch UI routes.
- If diagnosis succeeds: run `core` with `confirm_import=true`; then `predictions_a`; then `predictions_b`; then resumable `provider_odds` batches. Each writing phase must finish source/destination row-count verification and `PRAGMA foreign_key_check` before its durable completion marker is written.
- Expected export scope from the source audit: approximately 20.4k core rows including the owner and project work log; 25,971 prediction rows in shard A; 25,867 in shard B; 219,022 provider-odds rows in resumable 20k UUID batches. Preserve original owner UUID, IDs, coupon-leg references, nullable odds and work-log JSON.

### Cutover sequence — do not skip gates
1. Confirm `SUPABASE_DB_URL` is set privately, then run `diagnose` only.
2. Complete `core`, `predictions_a`, `predictions_b` and every `provider_odds` batch, with counts and foreign keys passing.
3. Compare the imported owner UUID and all business/finance relationships with the source. Do not create a replacement owner UUID.
4. Only after import verification, set the Cloudflare Worker secret `MONEYBALL_OWNER_SETUP_CODE`, initialize the existing imported owner row, and have the owner set a new D1 password. Remove or rotate the setup secret after activation.
5. Switch the app UI from Supabase to the same-origin D1 API only after a successful signed-in Android end-to-end check.
6. Verify on Android: dashboard, today's Europe/Brussels fixtures, scan summary, MAIN/MEGA coupon reads, coupon create, cancel/refund, reconcile/settlement, match results, prediction history and bankroll ledger. Confirm there are no duplicate stakes/returns or owner leaks.
7. Keep Supabase available and unchanged as rollback until production D1 operation is stable and all required records are reconciled.

### Current progress boundary
- Backend/schema/deployment readiness: implemented and deployed; current CI and Worker deploy are green.
- User-data migration: not started; blocked on confirmed read-only access to the Supabase PostgreSQL source.
- Frontend cutover: not started by design.
- Signed-in Android D1 end-to-end validation: not yet completed.
- Do not claim MONEYBALL is fully recovered or production-cutover complete until all three remaining gates pass.

## Update — read-only Supabase diagnosis passed (2026-12-16, Europe/Brussels)

This update is based on the completed GitHub Actions run and its actual job logs, not only the green summary badge.

### Confirmed run
- Workflow: `MONEYBALL Supabase to free D1 shards migration`.
- Run number: #1; GitHub Actions run ID: `49781433138`.
- Branch: `main`; commit: `cfa13f9d42bd2036b17f60f92dd6dd6b971f04f0`.
- Result: job `migrate` completed successfully in 18 seconds; the full run completed successfully in 22 seconds.
- The step `Verify the source database connection without exporting records` completed successfully.
- The workflow's import confirmation, export, all D1 write, count-verification and foreign-key import steps were skipped, as expected for `phase=diagnose` and `confirm_import=false`.

### Actual PostgreSQL diagnostic output
- PostgreSQL connection: **PASS**.
- Database: `postgres`; server version: `17.11`.
- Distinct business owner IDs reported by the diagnostic: **1**.
- Read-only table counts reported:
  - `matches`: 5,155
  - `predictions`: 51,862
  - `coupons`: 10
  - `coupon_legs`: 25
  - `match_results`: 2,415
  - `bankroll_transactions`: 10
  - `provider_odds`: 219,022
- Total rows counted by the diagnostic: **278,499**.
- The log explicitly states: `No source records were changed or exported.`
- Diagnostic completion message: `Connection diagnostic complete.`

### What this proves — and what it does not
- The GitHub Actions secret `SUPABASE_DB_URL` is being read successfully by the workflow, and the PostgreSQL Session Pooler connection currently works.
- This successful database connection is sufficient to move to a separately controlled export/import phase; it does not mean the data has already been migrated.
- The successful connection does not by itself establish that the earlier Supabase HTTP/egress restriction has been lifted for every API. The verified fact is that this PostgreSQL read-only diagnostic passed.
- No business records were exported, inserted into D1, modified or deleted by this run.
- Supabase remains the source of truth. D1 remains a parallel backend; frontend cutover remains false.

### Next gated action
- Before any write, re-check the exporter and import workflow against the exact current `main` revision and reconcile the diagnostic counts with the exporter manifest/table inventory. In particular, do not assume the diagnostic's selected-table total is identical to the full 27-table export manifest.
- Then the next possible write phase is `core` with `confirm_import=true`, but only after confirming the correct Cloudflare credentials/secrets are present and that the core import's preflight row ceiling and D1 daily write budget are satisfied.
- Keep the Supabase source intact. Do not run prediction shards or provider odds before the core-complete marker is verified.
- Since the database URI/password was accidentally pasted into the chat during setup, rotate the database password when operationally safe and update the GitHub Actions secret privately; never expose the new URI in chat or screenshots.


## Update — CORE first pass and verification parser repair (2026-12-16, Europe/Brussels)

### CORE run #2 — observed outcome
- Workflow run: #2, GitHub Actions run ID `49783077326`, branch `main`, source commit `12334e4a7508f61e2b512d0f7831373006472f28`.
- Input phase was `core`; `confirm_import=true`.
- The source export step completed successfully and emitted **20,391 records across 22 tables**:
  - app_users 1; scan_runs 217; matches 5,155; coupon-linked predictions 24.
  - coupons 10; coupon_legs 25; match_results 2,415; odds_snapshots 8; bankroll_transactions 10.
  - moneyball_global_scan_runs 1,957; moneyball_global_fixture_feed 4,671.
  - match_market_data 3,100; match_result_sources 2,723; mb_project_sources 18.
  - project_work_log 10; moneyball_tracker_categories 15; moneyball_tracker_category_aliases 14.
  - moneyball_tracker_source_audit 0; moneyball_jackpot_entries 0.
  - moneyball_prediction_scan_state 16; moneyball_reschedule_sync_state 1; moneyball_provider_cache 1.
- The workflow step **Import core records in foreign-key order** completed successfully. It wrote the exported SQL parts to `moneyball-global-db`.
- The later **Verify source counts against destination D1 counts** step failed because the old `check_d1_import.py` parser only read a single `results` envelope level. The Wrangler multi-statement file response nests individual D1 results, so the parser found no table rows and printed `got None` for every expected table.
- This is a result-parser defect, not evidence that each destination table was empty. Because the verification step failed, the foreign-key check and durable `core=complete` marker were correctly skipped. **CORE must not yet be treated as verified or complete.**
- Existing imports use `INSERT OR IGNORE`, so rerunning `core` after the parser fix is intended to replay safely without creating duplicate rows; the rerun must still prove destination counts and foreign-key integrity before the completion marker is written.

### Repair committed to main
- `scripts/check_d1_import.py` now recursively walks nested Wrangler JSON envelopes, supports flat and nested response shapes, preserves zero-row tables, handles a JSON document surrounded by ordinary text, and fails with an explicit missing-table diagnostic rather than reporting unexplained `None` values.
- Added `scripts/test_check_d1_import.py` covering flat and nested Wrangler result envelopes, zero-row tables, text-prefixed JSON, missing count rows and conflicting duplicate counts.
- Updated `.github/workflows/ci.yml` to compile and run the new regression test.
- Fix commits:
  - Parser: `357dc27cccc88a5559e05737f1aa6dcae7151c1c`.
  - Regression test: `ab16c69cc1d68ef4a30d4e75a9f4e9d9b065c59f`.
  - CI integration/current main: `fd58191614fdb688dec78a85ff49e8eecfe57075`.
- Moneyball CI run #1632 (GitHub Actions run ID `49784192780`) completed successfully on the current main commit. Confirmed passing steps include D1 migration utility compilation, the existing bounded SQL/idempotent retry test, the new nested Wrangler JSON regression test, full application tests, TypeScript, build and Wrangler dry-run.

### Next required action
- Rerun the same migration workflow on current `main` with `phase=core` and `confirm_import=true`. The workflow will re-export the same read-only source snapshot and replay the idempotent INSERT parts.
- Confirm that all 22 per-table destination counts match the export manifest.
- Confirm `PRAGMA foreign_key_check` returns zero violations and that the durable `core` marker is saved as complete.
- Only then may `predictions_a`, `predictions_b` or `provider_odds` be started.
- Supabase remains intact and authoritative. No frontend cutover or D1 owner activation has been performed.


## Update — CORE verification redesign and successful CI/deployment (2026-12-16, Europe/Brussels)

### CORE run #3 — confirmed outcome
- Workflow run: #3, GitHub Actions run ID `49785038362`, branch `main`, source commit `784d76970fa6f0481c50f41fe29049c673a2bb52`.
- Inputs: `phase=core`, `confirm_import=true`.
- Export of operational/core source data succeeded.
- Import step `Import core records in foreign-key order` completed successfully against `moneyball-global-db`.
- The source/destination verification step failed again. The reason was not missing imported rows: Wrangler's `d1 execute --remote --json --file verify.sql` response for a multi-statement SQL file exposed aggregate execution metadata instead of the individual SELECT result sets. Recursive JSON parsing cannot recover result rows that Wrangler did not return. The workflow correctly stopped before the foreign-key check and before writing the durable `core=complete` marker.
- **CORE is still not verified or complete.** The data import step succeeded and is safe to replay because SQL inserts use `INSERT OR IGNORE`; run #3 is not a successful migration completion.

### Final verification design
The previous multiple-SELECT approach and the first `UNION ALL` redesign were both retired. D1 has a compound-select guardrail, so verification must not depend on a 22-term UNION query.

The current implementation uses:
- `scripts/export_supabase_to_d1.py`: generates exactly one SQL `SELECT` statement with one scalar `COUNT(*)` subquery per expected table. Each output column is named `<table>__count`. It returns one row containing all counts; no UNION and no multi-statement file execution are needed.
- `.github/workflows/d1-data-migration.yml`: reads the generated SQL into a shell variable and calls Wrangler with `--command "$verification_sql"`, capturing the actual one-row result JSON.
- `scripts/check_d1_import.py`: recursively reads Wrangler envelopes and supports both tall `table_name/actual` results and the production wide `<table>__count` row. It preserves zero counts and rejects missing, non-integer or conflicting values.
- `scripts/test_d1_export_sql_chunks.py`: executes the generated single-row scalar-subquery statement in SQLite and verifies nonzero and zero table counts, one statement, and no compound SELECT.
- `scripts/test_check_d1_import.py`: tests flat, nested and wide Wrangler result shapes, zero-count tables, text-prefixed JSON, missing output and conflicting values.
- The checker and exporter remain read-only against the Supabase source. The import write remains a separate explicit `core` workflow phase.

### Final validation on current main
- Current main commit: `292830b677df2126c757926adff6363d06024925`.
- Moneyball CI #1642, run ID `49793037153`: **success**. Confirmed passing steps include D1 migration utility compilation, bounded/idempotent SQL import regression, nested/wide JSON count-parser regression, all app tests, TypeScript, build and Wrangler dry-run.
- Cloudflare Worker deployment #1159, run ID `49793037306`: **success**. The build, Worker deploy and production check of all four D1 databases with seven migrations all passed.
- The earlier CI failures #1637–#1641 were regression-test assertion issues while validating the new checker; the current #1642 is the first complete green run containing the final scalar-subquery verification implementation.

### Current data status and next action
- The CORE export manifest from the first attempts remains 20,391 records across 22 tables. The source remains read-only and authoritative.
- CORE data has been replayed into the main D1 database; Wrangler reported zero newly written rows for already-imported parts during retry, consistent with the idempotent `INSERT OR IGNORE` mechanism.
- Destination row counts have **not yet** been confirmed with the final scalar-subquery checker. `PRAGMA foreign_key_check` has not yet been reached for a successful CORE run, and the durable `core=complete` marker has not been written.
- Next: manually dispatch `MONEYBALL Supabase to free D1 shards migration` from current `main` with `phase=core` and `confirm_import=true`. This will safely replay existing inserts and then run the new single-row verification, foreign-key check and completion marker.
- Do not start `predictions_a`, `predictions_b` or `provider_odds` until the CORE run completes green and its `core=complete` marker is saved.
- Supabase remains intact and authoritative. D1 frontend cutover and D1 owner activation remain disabled.
- The PostgreSQL URI/password was pasted into the chat during setup and has not been rotated, at the user's request. The credential is not stored in repository files or documentation. Avoid displaying it again; rotation remains a security recommendation.


## Update — CORE run #5 root cause and count-only recovery (2026-12-16)

- GitHub Actions run #5 (49795799244) completed the Supabase core export and all ordered D1 core import steps successfully. It failed only in **Verify source counts against destination D1 counts**.
- Exact failure from the runner log: Wrangler rejected the leading SQL comment text in the --command argument as unknown CLI arguments (Unknown arguments: One-row destination count check...). This is a command-line parsing defect, not a PostgreSQL connection failure or an INSERT/foreign-key failure.
- The import uses INSERT OR IGNORE; the core import step completed successfully and is safe to replay. The source Supabase database remains read-only and unchanged. The core=complete marker was correctly not written because count/FK checks did not pass.
- The exporter now writes the single-row scalar-count verification SQL without SQL comments. The workflow also strips full-line SQL comments defensively before invoking Wrangler.
- Added a new workflow phase, verify_core: it opens a read-only Supabase transaction, computes the exact same expected core table counts (including only coupon/odds-referenced predictions), performs no row export and no data re-import, checks all destination D1 counts, runs PRAGMA foreign_key_check, and only then writes the final core=complete marker.
- The core phase remains available as a safe, idempotent fallback if count-only verification reveals any missing destination rows. Do not start prediction or odds shard imports until verify_core succeeds and the marker is present.
- Regression coverage now asserts that generated Wrangler --command SQL starts directly with SELECT and contains no full-line SQL comments.
- Current code change is on branch fix/d1-core-verification-only-20261216; it must pass CI and be merged before using the new verify_core phase.


## Update — verify_core dict-row fix merged and deployed (2026-12-16)

- The first count-only verification attempt, workflow run #6 / ID 49798177298, selected `verify_core` correctly and did not begin any row import. It failed during the source-count step because psycopg `dict_row` results were read using positional index `row[0]`, producing `KeyError: 0`.
- PR #92, **Fix verify_core COUNT rows with psycopg dict_row**, added `count_value` to support both dictionary and tuple cursor row shapes and added a regression test for both forms.
- PR #92 was merged into `main` at commit `3c55b34b217825dc0bf26a1426b67dc9c47e1717`.
- Main-branch Moneyball CI run #1647 (run ID `49798545854`) completed successfully: D1 utility validation, SQL chunk/idempotency tests, Wrangler JSON parser tests, full application tests, TypeScript, build and Wrangler dry-run all passed.
- Cloudflare deploy #1162 (run ID `49798545974`) completed successfully: tests, TypeScript, Worker build, deployment, and verification of all four production D1 databases plus seven migrations all passed.
- The latest deployed main therefore contains the count-only verification fix. The only remaining CORE action is a new manual workflow dispatch with branch `main`, phase `verify_core`, and confirmation `true`.
- Do not use phase `core` for this next step unless the count-only verification detects actual missing destination rows. `verify_core` performs no business-row re-import; it compares source counts, checks destination counts, runs the foreign-key integrity check, and writes the completion marker only after success.
- Supabase remains read-only and the production frontend has not been switched to D1. CORE is not declared complete until the verification logs and `core=complete` marker are confirmed.


## Update — CORE verification completed successfully (2026-12-16)

- Manual workflow run #7 / ID `49798973818` on `main`, phase `verify_core`, completed with **success**.
- This was a count-only recovery/verification pass: source count queries ran successfully; all business-row import steps were skipped, including core rows, prediction archives and provider-odds batches.
- Destination verification output: **all 22 source table counts match the destination D1**. The counts recorded were:
  - app_users 1; scan_runs 217; matches 5,155; predictions 24.
  - coupons 10; coupon_legs 25; match_results 2,415; odds_snapshots 8; bankroll_transactions 10.
  - moneyball_global_scan_runs 1,957; moneyball_global_fixture_feed 4,671.
  - match_market_data 3,100; match_result_sources 2,723; mb_project_sources 18; project_work_log 10.
  - moneyball_tracker_categories 15; moneyball_tracker_category_aliases 14; moneyball_tracker_source_audit 0; moneyball_jackpot_entries 0.
  - moneyball_prediction_scan_state 16; moneyball_reschedule_sync_state 1; moneyball_provider_cache 1.
- The checker reported: `D1 import verification passed. All 22 source table counts match the destination.`
- Foreign-key check: `PASS: PRAGMA foreign_key_check returned zero violations.`
- The `Save verified core import marker` step completed successfully against remote `moneyball-global-db`. Wrangler reported the state upsert successful (1 query; rows written 2; changed_db true), so CORE completion marker was committed only after both count and FK checks passed.
- Overall GitHub Actions run conclusion: **success**.
- Supabase source was only read. No business rows were re-imported in this run.
- **CORE is now verified complete.** The next migration phases can proceed in this order: `predictions_a`, `predictions_b`, then `provider_odds` (UUID-keyset batches). Keep Supabase intact and do not switch the frontend to D1 until every remaining shard, owner-scoped API read path and Android end-to-end checks pass.


## Update — Predictions A shard imported and verified (2026-12-16)

- Manual workflow run #9 / ID `49799969270` on `main`, phase `predictions_a`, completed with **success** in 7m30s.
- CORE marker check passed; existing CORE records were not re-imported.
- Exported and imported the UUID-partitioned prediction archive into remote database `moneyball-predictions-a-db`.
- Destination verification passed for all four source tables: `app_users=1`, `scan_runs=217`, `matches=5155`, `predictions=25971`. The checker reported: `D1 import verification passed. All 4 source table counts match the destination.`
- `PRAGMA foreign_key_check` returned zero violations.
- `Save verified prediction shard marker` completed successfully against `moneyball-predictions-a-db`.
- Overall workflow conclusion: **success**. No provider-odds or Predictions B imports were run in this phase.
- Next eligible phase: `predictions_b`, after confirming the Predictions A marker is readable; then `provider_odds` in resumable UUID batches. Keep Supabase intact and do not switch the frontend to D1 until all remaining migration phases and API/Android end-to-end checks pass.


## Update — Predictions B import interrupted by Cloudflare D1 authorization (2026-12-16)

- Manual workflow run #10 / ID `49801641392` selected phase `predictions_b` correctly. CORE marker guard and destination shard-state check both passed; source export completed.
- Source manifest counts: app_users 1, scan_runs 217, matches 5,155, predictions 25,867.
- During remote import to `moneyball-predictions-b-db`, app_users, scan_runs and all match dependency SQL parts completed successfully. Predictions part `predictions.part0001.sql` also completed (1,250 prediction rows written). The next file, `predictions.part0002.sql`, failed during the Cloudflare D1 `/import` API request with `Authentication error [code: 10000]`.
- Verification, foreign-key check and `predictions_b=complete` marker were not run. Do not mark the shard complete or proceed to provider odds.
- SQL export uses `INSERT OR IGNORE`, so already imported dependency rows and prediction part 0001 are safe to replay. Do not delete the partially imported B data. Re-running predictions_b after credentials are corrected is idempotent; full source-vs-destination count verification must pass before the marker is saved.
- Cloudflare's current D1 API reference says the D1 `/import` endpoint requires `D1 Write`; the dashboard equivalent is Account > D1 > Edit. Error 10000 indicates the token lacks the scope required by the endpoint. The runner also reports that Wrangler is using a User API Token. Create a dedicated Account API Token scoped to the Moneyball Cloudflare account with both Workers Scripts Edit (Workers Editor, needed by the existing Cloudflare deploy workflow) and D1 Edit (D1 Write, required by the D1 import endpoint), then replace the GitHub Actions secret `CLOUDFLARE_API_TOKEN` (never put the token in chat or commit it).
- Added a D1 Write permission preflight to branch `fix/d1-write-token-preflight-20261216`. It uses the same remote `--file` import endpoint against the selected database and creates/drops a throwaway probe table before any bulk export, so insufficient D1 Write permission fails fast and leaves no probe table. Regression coverage verifies the probe SQL leaves no table behind.


## Update — dedicated D1 migration token split (2026-12-16)

- PR #94, **Use a dedicated D1-only token for migration**, passed Moneyball CI #1654 (run ID `49808043804`) and was merged into `main` at commit `521ef751f33877d3ea1bf1d99664f0326fe12513`.
- Audited the resulting workflow files on `main`: `.github/workflows/d1-data-migration.yml` now references `secrets.CLOUDFLARE_D1_API_TOKEN` for all 15 Cloudflare Wrangler secret injections and has zero references to `CLOUDFLARE_API_TOKEN`.
- `.github/workflows/deploy-cloudflare.yml` intentionally remains unchanged and continues to use `secrets.CLOUDFLARE_API_TOKEN`; it does not reference the D1-only token.
- The user must create an Account API Token with only Account > D1 > Edit (D1 Write), then save it as the GitHub Actions repository secret named exactly `CLOUDFLARE_D1_API_TOKEN`. Do **not** replace or modify the existing `CLOUDFLARE_API_TOKEN`.
- The migration workflow now uses a non-destructive-to-business-data permission preflight against the selected D1 database before source export and bulk import. It creates and drops a throwaway probe table via the D1 import endpoint; this is solely a permission test.
- CI on main after merge: run #1655 / ID `49809976592`; Cloudflare deploy #1167 / ID `49809976769` are queued/in progress at checkpoint creation and must be checked before declaring deployment verification complete. Deploy workflow still has its original deployment token.
- Predictions B run #10 / ID `49801641392` remains failed and incomplete. Its partial D1 rows are retained and can be replayed idempotently once the new D1 token is installed. No shard completion marker exists yet; do not proceed to provider odds or frontend cutover.


## Update — Predictions B fully imported and verified (2026-12-16)

- Existing workflow run #10 / ID `49801641392`, retry attempt 2, completed with **success** on branch `main` (source commit `f37888083fd345fb9cb09f94c67c58777b65ab5c`).
- The retry exported the B shard read-only from Supabase: `app_users=1`, `scan_runs=217`, `matches=5,155`, `predictions=25,867`; total expected records 31,240. Source log explicitly states that no Supabase data was changed.
- Import to `moneyball-predictions-b-db` completed through `predictions.part0104.sql`. The previous partial batch data was retained and safely replayed.
- Destination verification passed all four tables: `app_users=1`, `scan_runs=217`, `matches=5,155`, `predictions=25,867`. Log: `D1 import verification passed. All 4 source table counts match the destination.`
- `PRAGMA foreign_key_check` returned zero violations.
- `Save verified prediction shard marker` succeeded. Run #10 attempt 2 conclusion: **success**.
- A subsequent run #11 / ID `49813075588` on current `main` completed successfully and confirmed the state reader returns `predictions_b: already imported`; all import steps were intentionally skipped because the completion marker exists. This is a safe no-write confirmation, not a second import.
- Dedicated D1 token split is now merged at `521ef751f33877d3ea1bf1d99664f0326fe12513`; main CI and Cloudflare deploy including checkpoint commit `9a7959b4b7e8a9601261e93c664e14bbefcabf8b` succeeded.
- Current verified migration state: CORE complete, Predictions A complete (25,971 predictions), Predictions B complete (25,867 predictions). Provider odds remains the next phase; it is resumable and must be run in UUID batches with dependency marker, per-batch cursor/count verification and FK integrity checks. Keep Supabase intact and do not switch frontend to D1 until provider odds and application read-path/end-to-end checks pass.

## Update — Provider Odds export dict-row correction (2026-12-16, Europe/Brussels)

- Manual workflow run #12 / ID `49816632444` on `main`, source commit `cd12f1bf1bbdb3d6178867c87d598caf3074449c`, selected `phase=provider_odds` with confirmation enabled.
- CORE completion-marker guard passed. Provider Odds state was `imported_rows=0`, `status=in_progress`, dependency marker pending; the dedicated D1 Write preflight succeeded against `moneyball-provider-odds-db`.
- The read-only export then failed at the provider source-total query with `KeyError: 0`. `open_source()` configures psycopg `dict_row` globally, but this count query read the returned mapping with positional index `[0]`.
- The failure occurred before the dependency import, Provider Odds import, destination count verification, foreign-key check, or either durable state-marker update. No Provider Odds data was imported in run #12 and no cursor was advanced. Supabase source transaction was read-only; CORE and both prediction shard completion markers remain intact.
- PR #95, **Fix Provider Odds export count with psycopg dict rows**, changed the source COUNT query to return `AS count` and use the existing `count_value()` helper, already covered for dictionary and tuple rows by `test_count_value_supports_psycopg_row_shapes`.
- PR #95 merged to `main` at commit `14fcea717ed9e7dca950e3f76b3a76ec33a472dc`.
- PR CI #1658 / run ID `49817785933`: **success**. D1 migration utility validation, bounded SQL/idempotent retry tests, Wrangler JSON parser tests, full application tests, TypeScript, build and Worker dry-run all passed.
- Main CI #1659 / run ID `49818068520`: **success**. Production Cloudflare deploy #1170 / run ID `49818068558`: **success**, including verification of all four production D1 databases and seven migrations.
- **Next action:** manually dispatch `MONEYBALL Supabase to free D1 shards migration` from current `main` with `phase=provider_odds` and `confirm_import=true`. Since no cursor was saved, this will start with the first UUID batch; it must export dependencies, import the batch, verify cumulative source/destination counts, run `PRAGMA foreign_key_check`, and only then save dependency and UUID cursor markers.
- Do not launch another Provider Odds run until the current batch finishes successfully and the cursor is verified. For each later batch, re-dispatch the same phase once; do not reset markers or manually change the cursor.
- Supabase remains intact and authoritative. Do not switch frontend traffic to D1 until all Provider Odds batches, full count/FK audits, D1 application read-path checks and Android end-to-end verification are complete.

## Update — Provider Odds batch 1 imported, count-verified and cursor saved (2026-12-16, Europe/Brussels)

- Workflow run #13 / ID `49818818534`, branch `main`, source commit `9c4de1fb5ede68c42b85ba461832882b36617971`, phase `provider_odds`, completed with **success**.
- The corrected read-only exporter completed the first UUID keyset batch: `provider_odds=20,000` rows, cumulative progress `20,000 / 219,022`.
- Last UUID in the imported first batch: `1754532c-5a2a-4eed-aa1c-e297607868b3`.
- First-run dependency tables were exported and imported before odds rows. Source/destination counts verified: `provider_odds=20,000`, `app_users=1`, `scan_runs=217`, `matches=5,155`. Checker output: `D1 import verification passed. All 4 source table counts match the destination.`
- Integrity check: `PRAGMA foreign_key_check` returned zero violations.
- Both durable state writes succeeded after count and FK verification: `odds_dependencies=complete` and Provider Odds cursor advanced to the last UUID above with `imported_rows=20,000`, `expected_rows=219,022`, `status=in_progress`.
- Run conclusion: **success**. The first 20,000 Provider Odds records are now imported and verified in `moneyball-provider-odds-db`. No Supabase source records were changed.
- Remaining Provider Odds rows: **199,022**. At the configured 20,000-row cap this requires ten more batches (nine full 20,000-row batches and one final 19,022-row batch).
- **Next action:** manually dispatch the same migration workflow from `main` with `phase=provider_odds` and `confirm_import=true`. The workflow reads the saved cursor and will export the next UUID keyset range; do not reset or manually edit the cursor. Wait for successful cumulative count verification, FK check and cursor save before dispatching each subsequent batch.
- Keep Supabase untouched and authoritative. Do not cut over frontend traffic until all 219,022 Provider Odds rows are verified and the D1 application read-path and Android end-to-end checks pass.


## Update — Provider Odds migration paused in favor of restoring live app functionality (2026-12-16, Europe/Brussels)

- Workflow run #14 / ID `49820261333`, branch `main`, source commit `ece485975110d75cf606cd342f21cfbf7de949d8`, phase `provider_odds`, completed with **success**.
- The second UUID-keyset batch exported and imported 20,000 rows. Cumulative destination verification passed: `provider_odds=40,000`; `D1 import verification passed. All 1 source table counts match the destination.`
- `PRAGMA foreign_key_check` returned zero violations. The durable cursor save completed successfully; last UUID is `2f21c7d0-0c69-4762-ae01-721116f8856f`; cumulative imported rows = 40,000 of 219,022.
- **Decision: pause further Provider Odds history migration.** Do not dispatch another `provider_odds` batch unless a later implementation audit proves the historical archive is required for a specific production feature. Keep the 40,000 imported rows and cursor as-is; do not delete, reset, or roll back them. Keep Supabase untouched as source of truth.
- Rationale from the existing production audit in `docs/PROJECT_STATE.md`: the 219,022 historical Provider Odds rows cover 286 matches but zero quotes were fresh within 6 hours or 24 hours; latest recorded quote was 2026-11-16 02:11:13 UTC. The MoviOdds cron is disabled because `MOVIODDS_API_KEY` is not configured. Historical quotes cannot supply current prices for today's fixtures.
- The operational goal is to restore the existing app's actual user workflow: today's eligible European senior fixtures → model predictions with rationale and data coverage → live/confirmed bookmaker quote with source and capture time → automatic selection only when model/value and quote-freshness gates pass → coupon preview/save and settlement. No fabricated odds and no stale quote may be presented as current. The app does not place real-money bets.
- Next work priority: audit/fix the existing live odds provider configuration and sync path, then verify quote freshness and bookmaker/market mapping on current fixtures; audit the candidate-selection and coupon flow end-to-end. Use existing Supabase-backed production paths until a tested replacement is ready. Do not switch frontend traffic to D1, do not activate D1 owner setup, and do not spend time importing the remaining 179,022 archival odds rows during this repair.
- Required proof before calling the user-facing workflow restored: a fresh current fixture is ingested; a real quote from an approved Belgian bookmaker is captured with provider, market, selection, decimal odds, prematch/suspended status and timestamp; model candidate is correctly evaluated; chosen type and exact quote are shown in the UI; coupon can be previewed and saved; no historical coupon, result or bankroll record is altered.


## Critical production access incident — Supabase 402 transfer restriction (2026-12-16)

- User's Android screenshot shows the production app's access-recovery screen explaining that Supabase has blocked API access after the plan transfer quota was exceeded. The login-link action is intentionally blocked by the application because Supabase cannot send the OTP while the provider restriction is active.
- Verified through Supabase management API: project `gzgeklcukrclgwbsmbsp` exists and reports `ACTIVE_HEALTHY`; its organization `yxdcleuupvnqbhbquayq` is on the **Free** plan. This status does not mean the Data/Auth/Functions API is unrestricted.
- Verified Supabase unified logs at 2026-12-16 14:16–14:37 UTC: repeated HTTP **402** responses from `/auth/v1/otp`, `/functions/v1/moneyball-predict` and `/functions/v1/moneyball-results-sync`. This directly confirms a provider-side service restriction, not a bad password, broken user account, frontend bug or missing database.
- Supabase current Billing FAQ documents that Free plan over-quota restrictions can return HTTP 402 for all API requests; usage restrictions are lifted when quota refills at the next billing cycle (after a possible delay) or immediately by upgrading the organization to Pro. Official reference: https://supabase.com/docs/guides/platform/billing-faq. Free plan unified uncached egress quota is 5 GB according to https://supabase.com/docs/guides/platform/manage-your-usage/egress.
- No billing/plan change was made. Do not attempt to bypass the restriction by exposing service_role credentials, replacing Auth with an insecure bypass, or moving production reads to D1. D1 migration is incomplete and does not contain a production-ready auth/session replacement.
- Immediate unblock requires the organization owner to either upgrade the Supabase organization to Pro in Billing, or wait until the usage quota resets at the next billing-cycle boundary. Check the organization Usage page and Billing page first to confirm the precise exceeded metric and reset date: https://supabase.com/dashboard/org/yxdcleuupvnqbhbquayq/usage and https://supabase.com/dashboard/org/yxdcleuupvnqbhbquayq/billing.
- Once the provider restriction is lifted, verify the auth OTP flow and the production dashboard's Supabase queries. Do not mark the app accessible until a real login/session and dashboard load are confirmed.


## Update — D1 access recovery UI deployed (2026-12-16, Europe/Brussels)

- User configured the Cloudflare Worker production secret `MONEYBALL_OWNER_SETUP_CODE` in the Production environment. Its value was never shared in chat or committed.
- Added a D1-first activation/login page at `/login`:
  - first activation submits the existing owner email, the user-entered setup secret and a new password (12–128 characters) to `POST /api/d1/auth/setup`;
  - subsequent login uses `POST /api/d1/auth/login`;
  - successful endpoints issue the existing 30-day HttpOnly/Secure/SameSite=Lax session cookie.
- Protected application route now checks `GET /api/d1/auth/me` and no longer requires Supabase Auth merely to enter the protected panel.
- Replaced the main panel with an owner-scoped D1 dashboard summary from `GET /api/d1/dashboard` (today's matches/predictions, coupons in play and bankroll). This is a minimal recovery panel, not yet a full D1 replacement for every legacy subpage or scan/provider write flow.
- Production D1 health/deploy verification is included in the successful Cloudflare deploy job and verifies all four D1 bindings and seven migrations.
- Source/CI commits:
  - login + D1 first activation: `3a09601b3047e2c1628287d5c8a8655c948b0a5c`
  - D1 protected route: `77b6f7e3c5b243b1de12c050db37b6f8f0c14201`
  - D1 dashboard panel: `ab840807f380fd241a49d1a424b9d5c8c059bcda`
- Verified GitHub Actions:
  - CI run `49824804002`: **success** for `ab840807f380fd241a49d1a424b9d5c8c059bcda`.
  - Cloudflare deploy run `49824804030`: **success** for the same commit; steps include `Deploy to Cloudflare Workers` and `Verify all four production D1 databases and seven migrations`, both success.
- Remaining user-facing smoke test: open `https://moneyball-global.damianwalus3.workers.dev/login`, activate the already-imported owner with the saved setup secret and chosen password, then confirm redirect to `/panel` and that the D1 dashboard loads. Do not send the setup secret through chat.
- Supabase is untouched. Its Free-plan Egress restriction remains external; the D1-first login and minimal dashboard remove that dependency for this initial entry flow. Other legacy subpages and prediction/odds generation paths may still require additional D1/API work and must not be described as fully migrated.

## Update — PBKDF2 password login merged and deployed (2026-12-16, Europe/Brussels)

- PR #99 merged to `main` as `cc6b2a7d3c98964af67c77208efdba2295c53a17`.
- Standard D1 login now uses email + password and does not require the Cloudflare Worker secret.
- First activation uses the existing imported owner email, `MONEYBALL_OWNER_SETUP_CODE`, and a new 12–128 character password. The imported owner UUID is retained. The PBKDF2-SHA256 hash uses 120,000 iterations and a random 16-byte salt.
- First activation expires any legacy key-only sessions before creating the first password-backed session. Password recovery continues to use the Worker secret, rotates the password and expires existing sessions.
- Sessions remain 30-day HttpOnly/Secure/SameSite=Lax cookies. No schema migration was needed and no match, prediction, coupon, result or bankroll rows were altered.
- Main CI run `49846790755`: SUCCESS. Cloudflare deployment run `49846790903`: SUCCESS. Deploy and the post-deploy four-D1/seven-migration health verification both passed.
- Production `/api/d1/health` after release: `schema_ready=true`, `auth_crypto_ready=true`; all four D1 databases ready, 7/7 migrations, no missing tables.
- Still pending: user’s Android first-activation/password-only sign-in smoke test. Keep `MONEYBALL_OWNER_SETUP_CODE` only in Cloudflare Worker Production secrets; never send it through chat.
- Separate current odds blocker remains: production health reports `api_football_key_configured=false`. Fresh API-Football quotes will not import until the approved `API_FOOTBALL_KEY` secret is configured in Worker Production. No odds or winning values may be fabricated.
- D1 remains a parallel recovery backend: health still reports `production_cutover=false` and `user_data_migrated=false`. Supabase is untouched and historical Provider Odds import remains paused at 40,000/219,022 because the rest are archival/stale.
- Full application readiness is not declared: verify Android sign-in, a current real Belgian bookmaker quote, the scan decision, coupon preview/save and settlement without altering historical records.


## Update — D1 coupon write idempotency fix merged and deployed (2026-12-16, Europe/Brussels)

- PR #100 merged to `main` as `ef7a7e7e772dd773e24bb74efeef060c3edbd4b7`.
- Root cause: the server persisted an idempotency receipt for each `(owner_id, request_id)`, but the browser generated a new request ID inside every call to the D1 coupon writer. If the server committed a coupon and its response was lost, retrying the same preview could use a different key and write another coupon plus another EUR 5 stake transaction.
- Fix: each generated coupon preview now gets one stable request ID. The D1 browser API requires the caller to provide it. Failed/ambiguous saves retain that same ID for retry; confirmed success, clearing the preview or generating a different preview clears/replaces it. A new intentional preview receives a new key.
- Added regression coverage asserting that repeated submission of the same pending save sends the same `request_id` and keeps the fixed EUR 5 stake.
- Exact PR-head Moneyball CI run `49864879727`: SUCCESS. Tests, TypeScript, build and Wrangler dry-run all passed.
- Exact main Moneyball CI run `49865117465`: SUCCESS.
- Exact Cloudflare deploy run `49865117450`: SUCCESS. `Deploy to Cloudflare Workers` and `Verify all four production D1 databases and seven migrations` both passed.
- Deployed production Worker version: `41936eb3-0295-4eb9-9b6e-903470a8a731`.
- Independent live `/api/d1/health` check after deployment: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; main, predictions_a, predictions_b and odds all ready, 7/7 migrations, no missing tables.
- No D1 schema migration or production data write was required by this change; no existing coupon, coupon leg, result or bankroll record was modified.
- Still not full application completion: health reports `api_football_key_configured=false`, `production_cutover=false` and `user_data_migrated=false`. Fresh automated bookmaker quotes therefore remain unavailable through API-Football until the approved Worker Production secret is configured. Android authenticated E2E of coupon preview/save/retry/settlement is still outstanding. Preserve the odds freshness and prediction eligibility gates; do not make test coupons or bypass the gate to simulate readiness.
