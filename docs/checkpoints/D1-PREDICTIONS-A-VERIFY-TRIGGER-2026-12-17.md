# Prediction shard A verification trigger

This operations commit runs only `verify_predictions_a`.

The workflow must:
- Require the verified core marker.
- Read the complete shard-A source set using a PostgreSQL READ ONLY transaction.
- Verify exact source prediction IDs and owner UUIDs in `moneyball-predictions-a-db`.
- Verify owner-scoped fixture and scan-run dependency IDs.
- Run `PRAGMA foreign_key_check` on shard A.
- Only then update the existing shard-A marker from the newly verified manifest.

This trigger must never import business records. Do not start shard B or provider odds until verification succeeds.
