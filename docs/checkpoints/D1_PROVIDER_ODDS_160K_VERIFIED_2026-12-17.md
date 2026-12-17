# D1 provider odds batch checkpoint — 160,000 verified — 2026-12-17

## Last completed batch
- Workflow: #50168029485 — SUCCESS.
- Branch: `ops/d1-migration-provider-odds`; workflow commit: `378a9a1ce5e3cf8cb9eaca5d4a509f4645fb438f`.
- Import started from stored progress: 140,000 / 219,022.
- Export/import batch: 20,000 provider_odds rows.
- Verified destination progress recorded by migration output: 160,000 / 219,022.
- Export cursor after this batch: `bae48636-6a8a-4a3a-86d1-139179e46036`.
- All 80 generated source-ID verification files passed (250 IDs per file); workflow reported all source table counts match destination.
- `PRAGMA foreign_key_check`: PASS, zero violations.
- Provider-odds cursor/state update: SUCCESS.
- Remaining rows by source count: 59,022.

## Continuation
This commit is a deliberate trigger on the dedicated `ops/d1-migration-provider-odds` branch. The workflow derives the phase from this branch name, reads the verified cursor, and exports/imports the next resumable provider_odds batch. Do not restart from row zero or alter the cursor manually.

## Safety
- Keep imports additive and cursor-driven.
- Continue verifying every generated source-ID list and foreign-key check before saving the next cursor.
- Do not claim final completion until source count is exactly 219,022 and the final integrity checks pass.
- Do not shut down Supabase or change `production_cutover` / `user_data_migrated` until every other dataset, auth, application route, write path, Android smoke test and rollback gate is verified.
