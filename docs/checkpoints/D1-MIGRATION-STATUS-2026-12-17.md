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
