# Operational trigger — provider odds batch after 160,000 rows

Date: 2026-12-17 (Europe/Brussels)

This commit intentionally triggers the existing serialized provider-odds import workflow on the dedicated operations branch.

Preconditions:
- Previous provider-odds run 50168029485 completed successfully.
- Previous batch advanced the durable imported-row cursor from 140,000 to 160,000 of 219,022 rows.
- The batch exported 20,000 source rows and saved UUID cursor `bae48636-6a8a-4a3a-86d1-139179e46036`.
- All 80 source-ID groups (250 IDs per group) passed exact verification.
- Destination source table counts matched; `PRAGMA foreign_key_check` returned zero violations.
- The workflow reads the authoritative next UUID from `moneyball_import_state`; this document is a trigger only and is not used as a cursor value.
- No Supabase source rows are modified or deleted.
- Only the existing bounded 20,000-row provider_odds batch is eligible to run.
