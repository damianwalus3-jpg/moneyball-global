# Provider odds D1 migration trigger

Date: 2026-12-17

Preconditions confirmed:
- Core import marker verified.
- Prediction shard A source-ID verification completed successfully.
- Prediction shard B source-ID verification completed successfully in workflow run 50160453163: 127 source-key groups passed and foreign_key_check returned zero violations.

Run only the resumable provider_odds phase:
- Import operational dependencies only when their marker is absent.
- Export and import the next UUID-ordered batch only.
- Preserve the existing cursor and verify source IDs and owner scope.
- Advance the cursor only after exact source-key verification succeeds.
- Keep provider odds migration serialized; do not start a parallel D1 write workflow.

Source Supabase data remains read-only. Do not remove or alter any source rows.
