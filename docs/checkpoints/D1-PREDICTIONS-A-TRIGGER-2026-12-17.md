# D1 prediction archive shard A trigger

This small operations commit triggers only the `predictions_a` phase on the current main workflow.

Preconditions and safety:
- The verified core marker must already exist in `moneyball-global-db`.
- Import the UUID-partitioned prediction archive shard A into `moneyball-predictions-a-db` only.
- Use idempotent INSERT OR IGNORE batches.
- Preserve all pre-existing destination records.
- Verify exact source prediction IDs and original owner UUIDs in bounded chunks.
- Run `PRAGMA foreign_key_check` on the selected shard.
- Save the shard completion marker only after every validation passes.
- Do not start shard B or provider odds from this branch.
- Do not modify Supabase source data, authentication, betting criteria, stake, or refresh cadence.
