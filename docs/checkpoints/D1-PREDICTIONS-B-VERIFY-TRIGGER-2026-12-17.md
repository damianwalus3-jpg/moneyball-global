# D1 prediction shard B verification trigger

Date: 2026-12-17

This operations-only branch triggers the dedicated `verify_predictions_b` phase added in PR #200.

Preconditions:
- Core dataset marker is verified.
- Prediction shard A has passed exact source ID, owner-scope, and foreign-key verification.

Expected behavior:
- Export prediction archive B from Supabase using the read-only exporter.
- Do not trust or skip on the pre-existing B marker.
- Verify every source prediction ID and owner UUID in `moneyball-predictions-b-db`.
- Verify foreign-key integrity.
- Refresh the durable B marker only after all checks pass.

This phase does not re-import prediction records, delete data, or modify Supabase. Provider odds remain blocked until this verification passes.
