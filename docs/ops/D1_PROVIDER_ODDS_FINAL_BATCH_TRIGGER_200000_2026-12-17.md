# Operational trigger — final provider odds batch after 200,000 rows

Date: 2026-12-17 (Europe/Brussels)

This commit intentionally triggers the serialized provider-odds import workflow on the dedicated operations branch.

Verified preconditions:
- Previous provider-odds run #50170418407 (run number 82) completed successfully.
- Durable progress advanced from 180,000 to 200,000 of 219,022 rows.
- The 20,000-row batch saved UUID cursor `e9b437aa-bfa1-4aac-ac5a-177af0f00b2b`.
- All 80 source-ID groups (250 IDs per group) passed exact verification.
- All source table counts matched the D1 destination.
- `PRAGMA foreign_key_check` returned zero violations.
- The dedicated operations workflow now has the scoped migration-only concurrency lock also deployed to `main`.
- No other provider-odds migration workflow is active.

The workflow itself must read the authoritative cursor from D1 `moneyball_import_state`. This file is a trigger only; it is not a source of cursor values. The expected remaining source rows are 19,022. Final completion requires exact source-vs-D1 counts, all ID checks, zero FK violations and a persisted `status=complete` marker.
