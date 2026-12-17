# Operational trigger — provider odds batch after 140,000 rows

Date: 2026-12-17 (Europe/Brussels)

This commit intentionally triggers the existing serialized provider-odds import workflow on the dedicated operations branch.

Preconditions:
- Previous provider-odds run 50165926791 completed successfully.
- Previous batch advanced the durable imported-row cursor from 120,000 to 140,000.
- The previous batch passed all 80 source-ID groups (250 IDs per group), exact source-count verification, and PRAGMA foreign_key_check with zero violations.
- The workflow reads the authoritative next UUID from moneyball_import_state; it does not reuse this file's text as a cursor.
- No Supabase source rows are modified or deleted.
- Only the existing 20,000-row bounded provider_odds batch is eligible to run.
