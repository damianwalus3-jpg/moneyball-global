# Checkpoint — D1 history paging and staged database cutover

Date: 2026-12-17 (Europe/Brussels)

## Current production baseline

- Canonical repository: `damianwalus3-jpg/moneyball-global`, branch `main`.
- Main baseline reviewed for this work: `c6f6e1cd1b23de92be41d7f68af7cb6cd69d29bc`.
- Latest baseline Moneyball CI: run `50168694444`, SUCCESS.
- Latest baseline Cloudflare deployment: run `50168694468`, SUCCESS.
- D1 architecture has four production databases: operational/core, prediction shard A, prediction shard B, provider odds. The deploy workflow validates all four databases and eight migrations.
- The previous dashboard/Tracker reads (summary, selected picks, finances, categories, Jackpot, coupon list and latest scan) are already using D1 endpoints. The History view also reads D1, but had been permanently limited to the newest 100 decisions.
- Full Supabase cutover is NOT complete. Preserve Supabase as rollback/source-read-only while remaining reads/writes, authentication, user-device smoke tests and rollback checks are still being verified.

## Provider-odds migration — verified state

- Provider-odds source table total: 219,022 rows.
- Latest verified import batch: run `50168029485`, SUCCESS.
- Durable progress advanced from 140,000 to 160,000 rows.
- Imported 20,000 rows in UUID order; saved cursor `bae48636-6a8a-4a3a-86d1-139179e46036`.
- Exact verification passed for all 80 ID groups (250 IDs per group); source table counts matched destination counts.
- `PRAGMA foreign_key_check` returned zero violations.
- Next bounded batch was triggered on `ops/d1-migration-provider-odds` by commit `ce25b83508bd78425ccb8fd19abd8ef3cabb18d1`; workflow run `50169070360` was queued/in progress at checkpoint time. Do not start a parallel provider-odds import. Only trigger the next batch after this run succeeds and its cursor/count/FK evidence is checked.
- The process is read-only against Supabase. Never delete or rewrite Supabase source data as part of this migration.

## Active Moneyball rules — unchanged

- Coupon probability must be strictly greater than 65%.
- Expected value must be at least +3%.
- Odds must be fresh, prematch and confirmed from an accepted bookmaker before selection.
- Virtual coupon stake remains €5.
- Geographic scope remains eligible European senior men's domestic leagues.
- API-Football retains its existing application tasks. FootyNomad and ESPN retain the independent dual-source results responsibility.
- Never claim production coupon import or automatic settlement from CI alone; require authenticated app evidence and persisted record tracing.

## This PR — D1 History pagination

- Adds stable keyset paging ordered by `created_at DESC, id DESC`.
- Merges and de-duplicates the main operational database plus prediction shards A and B before returning each page.
- Uses an owner-scoped cursor; each page attaches the matching owner-scoped D1 match details.
- UI adds an explicit “Wczytaj starsze decyzje” action. Search/status filters remain local to the pages currently loaded and the UI states that.
- Polling stops after multiple history pages are loaded to avoid repeatedly refreshing the entire older history.
- New helper tests cover ordering, cursor generation, mirrored IDs and empty-page behaviour.
- PR #205 must pass CI before merge. Deploy and authenticated mobile smoke test remain required after merge.

## Next verification order

1. Confirm provider-odds workflow run `50169070360` completed successfully; record imported-row count, last UUID cursor, exact ID verification and zero FK violations.
2. Continue the next provider-odds batch only after step 1 passes.
3. Confirm PR #205 CI on its latest head; fix any type/test/build failure before merge.
4. After merge, verify exact main SHA, full CI, Cloudflare deployment and four D1 health checks.
5. On Android, validate history pages, match details, no duplicates or missing rows, and verify the authenticated D1 login/data read.
6. Continue the remaining Supabase call-site audit. Do not set `production_cutover=true` or `user_data_migrated=true` until every required flow and rollback gate is verified.
