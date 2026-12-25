# D1 prediction archive shard B trigger

Preconditions:
- Main/core import marker is complete and verified.
- Prediction shard A has exact source-ID/owner verification, zero FK violations and a durable complete marker.

This trigger runs only `predictions_b`:
- Read-only source export for shard B.
- Idempotent bounded import into `moneyball-predictions-b-db` only, preserving existing rows.
- Exact source ID and owner verification in bounded chunks.
- `PRAGMA foreign_key_check` must return zero violations.
- Persist shard B completion marker only after all checks pass.

Do not start provider odds until this run succeeds. Do not modify Supabase source records or any app/business settings.
