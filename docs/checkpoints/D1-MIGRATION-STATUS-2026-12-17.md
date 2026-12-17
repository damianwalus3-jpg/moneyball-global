# MONEYBALL GLOBAL — D1 migration status checkpoint

Date: 2026-12-17 (Europe/Brussels)

## Confirmed source
- Authoritative Supabase project from README: `gzgeklcukrclgwbsmbsp`.
- PostgreSQL connection diagnostic run: [50146373964](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50146373964) — SUCCESS.
- PostgreSQL 17.11, exactly one distinct business owner.
- Read-only sample counts: matches 5,155; predictions 51,862; coupons 10; coupon legs 25; match_results 2,415; bankroll_transactions 10; provider_odds 219,022.
- Total sample counted by diagnostic: 278,499 rows.
- Log explicitly confirmed no source records were changed or exported.

## Destination
- Existing Cloudflare D1 shards: `moneyball-global-db`, `moneyball-predictions-a-db`, `moneyball-predictions-b-db`, `moneyball-provider-odds-db`.
- All four schemas and nine additive migrations were verified by production deploy run [50145445643](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50145445643) — SUCCESS.
- Schema deployment is not business-data migration.

## Migration workflow
- Exporter: `scripts/export_supabase_to_d1.py`, PostgreSQL transaction READ ONLY, excludes Supabase password hashes and sessions, preserves the original owner UUID.
- Import workflow: `.github/workflows/d1-data-migration.yml`, with phases `diagnose`, `core`, `verify_core`, `predictions_a`, `predictions_b`, `provider_odds`.
- Core import requires D1 Write preflight, bounded idempotent INSERT OR IGNORE batches, source/destination row count comparison, `PRAGMA foreign_key_check`, then durable completion marker.
- Prediction archives split the full historical prediction table over shards A/B. Provider odds are imported in resumable 20,000-row UUID-keyset batches.
- No source deletion is part of the migration.

## Current execution status
- Core push workflow run [50146760187](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50146760187) was cancelled while pending with no jobs.
- Core PR-triggered workflow run [50147311572](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50147311572) remained pending with no jobs.
- Latest core push workflow run [50147644734](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50147644734) is pending; no job was created and no export/import logs exist yet.
- Moneyball CI PR check [50147311980](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50147311980) completed SUCCESS.
- Therefore: **zero business records are confirmed imported to D1; source of truth remains Supabase; no frontend cutover has occurred.**
- Do not trigger another core run until the current pending run is inspected/resolved. The import is idempotent but duplicate attempts can consume D1 daily row-write quota.
- Do not disable/delete/pause Supabase yet.

## Auth cutover
- D1 password auth exists at `/api/d1/auth/setup` and `/api/d1/auth/login`.
- The exporter imports the existing owner UUID but intentionally does not copy Supabase password hashes/tokens/sessions.
- After all source records are imported and validated, the existing owner must perform the one-time D1 password setup with the Cloudflare Worker setup secret stored privately; do not ask for that secret in chat.
- Frontend routes still need an audited switch from Supabase to D1. Keep Supabase as rollback until all four D1 shards, FK/count checks, owner isolation and Android smoke tests pass.

## Next actions
1. Inspect why GitHub Actions run 50147644734 remains pending with no job; do not initiate duplicate imports.
2. Once a runner creates the core job, verify exporter manifest, D1 write preflight, every imported table count, foreign-key check and durable core marker.
3. Run and verify predictions A, predictions B and provider odds in separate phases/batches.
4. Only then complete frontend/auth cutover and keep the original Supabase database untouched as rollback until end-to-end verification.


## Update after PR #192
- PR #192 merged to main: c8602de6a10c92f4ca9d5270cddfd5d9e80f6c83.
- CI for the source-ID verification fix: run [50149928022](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50149928022) — SUCCESS.
- Verification now checks exact exported IDs in bounded groups of 250 and validates owner IDs; keyless owner-scoped tables are counted only for the original owner. Existing extra D1 records are retained.
- Regression tests cover extra pre-existing D1 records, owner mismatch, empty key sets, missing verification chunks, and aggregated results.
- Core retry triggered by operations PR #193. Run [50150194996](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50150194996) is currently IN_PROGRESS. D1 Write preflight succeeded; export of operational/core records is running. No completion marker or final verification is confirmed yet.
- Do not start prediction or odds shards until core completes with exact ID verification and PRAGMA foreign_key_check.


## Update 2026-12-17 — PR #195 and core verification retry

### Application cutover progress
- PR #195 merged to main: `af9015a1288a8deb1d6928da201464ea5dfee949`.
- CI run [50153726536](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50153726536) — SUCCESS. The run passed all 342 tests, TypeScript type-check, build, Cron handler validation and Cloudflare Worker binding dry run.
- Production deployment run [50153925916](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50153925916) — SUCCESS. The Worker deployed and all four production D1 databases/eight migration checks passed.
- The results page now reads from D1 (operational DB + prediction shards A/B), with owner-scoped result search/pagination and summary counters. Manual result sync now calls the existing D1 dual-source FootyNomad + ESPN pipeline and stores the sync run in D1. The password recovery page routes into the existing D1 login/recovery flow.
- No probability threshold, EV minimum, virtual stake, Europe-only scope, provider responsibilities or refresh cadence was changed.
- Supabase is NOT deactivated. The central `src/lib/db.ts` still has multiple Supabase queries and mutations; overall UI/data-layer cutover is incomplete.

### Core verification issue and retry
- The first `verify_core` attempt [50151663536](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50151663536) passed read-only export and ran source-key queries, but failed because Wrangler `d1 execute --file` did not expose SELECT result rows to the verification parser. This does not prove source IDs are missing.
- PR #195 corrected the workflow to run validation SELECTs with Wrangler `--command` while keeping all import writes unchanged.
- Retry trigger commit on `ops/d1-migration-verify-core`: `c3b2d6d898cdd6a331c27cffb9ac483d5d9c415e`.
- Push run [50153986233](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50153986233) is the branch-local workflow execution; it was created from the older branch workflow copy and must not be used to certify command-mode validation.
- PR run [50153998296](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50153998296) is queued behind the migration concurrency group. Confirm it runs the updated `main` workflow with `--command` before relying on its outcome.
- No verified core completion marker, no successful `PRAGMA foreign_key_check`, and no permission to start prediction/odds shards until the updated PR workflow succeeds.

### Still incomplete
1. Verify core owner-scoped source IDs and empty foreign-key check; then save the core marker.
2. Import and verify prediction history shard A, then B (source prediction archive: 51,862 rows; core retains only rows required by coupon/odds dependencies).
3. Import provider odds to `moneyball-provider-odds-db` in resumable UUID batches (source 219,022 rows).
4. Finish remaining Supabase-backed reads and writes in `src/lib/db.ts` and connected pages/modules.
5. Activate D1 owner password privately, verify owner isolation and all auth lifecycle paths.
6. Run Android/mobile end-to-end tests, keep rollback available, and only then retire Supabase.


## Confirmed core verification — 2026-12-17 20:52 UTC
- Updated workflow run [50153998296](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50153998296) completed SUCCESS in `verify_core` phase.
- D1 source-ID/owner-scoped verification passed all 80 verification groups: `D1 import verification passed. All 80 source table counts match the destination.`
- `PRAGMA foreign_key_check` returned zero violations.
- Durable core marker write completed successfully: `core_state.sql` executed with one row written.
- The phase was verification-only: core INSERT steps were skipped. No business records were re-imported in this run.
- Core is now VERIFIED. Next safe migration phase: `predictions_a`; then B, then provider odds, each serialized and verified independently.
- Older push run [50153986233](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50153986233) is a stale branch-workflow run that failed; it is superseded by the successful updated PR workflow above.

## App migration progress update
- Bankroll D1 CRUD is being prepared on branch `work/d1-bankroll-cutover-20261217`; it is not merged or production-deployed yet.
- The migration must preserve chronological running balances, owner isolation, coupon references and €5 virtual stake behavior. Production dummy transactions must not be inserted for smoke tests.


## Update — prediction shard A verified; shard B queued (2026-12-17 21:08 UTC)
- Verification run [50156258684](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50156258684) completed SUCCESS.
- The verifier reports: `D1 import verification passed. All 127 source table counts match the destination.`
- All 127 bounded source-ID groups passed (last group contains 221 rows); owner UUID checks passed.
- `PRAGMA foreign_key_check` returned zero violations.
- The workflow wrote the verified prediction shard A marker (one row written). Existing data was not re-imported or deleted during this verify-only phase.
- Bankroll PR #196 merged as `b1b10b9f7a1f67d47c320b7509213501c6ea1faa`; CI run [50156230496](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50156230496) and Cloudflare deploy [50156230318](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50156230318) succeeded. The D1 bankroll UI uses owner-scoped D1 reads and transaction CRUD; balance rebuild is server-side.
- Prediction B trigger PR #198 created. A duplicate verify-A push run [50156268405](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50156268405) is still running under the migration concurrency group and must finish before B can execute. A first B trigger run [50157513010](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50157513010) was cancelled by concurrency; it has not imported B.
- Next: wait for stale verify-A run to finish; rerun B trigger after the queue is free; then validate B and proceed to provider odds.
