# Provider odds D1 migration — next serialized batch trigger

Date: 2026-12-17

The previous provider-odds batch advanced the verified cursor to 120,000 of 219,022 rows. Continue with exactly one next UUID-ordered batch from the durable D1 cursor.

Safety requirements:
- Keep the existing core, prediction A, prediction B, and odds dependency markers.
- Do not re-import completed dependencies.
- Verify every source provider_odds ID and owner UUID for this batch.
- Run foreign_key_check before persisting the new cursor.
- Preserve Supabase as read-only source and do not delete any source data.
