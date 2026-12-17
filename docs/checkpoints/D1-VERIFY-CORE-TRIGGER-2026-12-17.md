# D1 core verification trigger

This commit intentionally triggers the dedicated `verify_core` workflow phase from the current `main` implementation.

Safety constraints:
- Do not replay core business-data INSERT statements.
- Re-export the source owner and expected source IDs using a read-only PostgreSQL transaction.
- Verify exact source IDs and owner-scoped rows in the existing `moneyball-global-db` destination.
- Preserve pre-existing destination records; do not compare whole-table totals as if the destination had been empty.
- Run `PRAGMA foreign_key_check`.
- Only write the durable `core` completion marker after all checks pass.
- Supabase remains the source of truth and rollback until every shard, frontend path, authentication flow, and Android smoke test is verified.
