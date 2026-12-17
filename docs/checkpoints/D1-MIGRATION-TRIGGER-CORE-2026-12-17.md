# D1 core import trigger

This operations branch selects the `core` phase of `.github/workflows/d1-data-migration.yml`. The user explicitly requested migration. The existing exporter is read-only against PostgreSQL; destination writes are bounded, idempotent, row-count checked and foreign-key checked. This phase imports the operational records into `moneyball-global-db` only.

Retry after the prior queued run was cancelled; this push selects the same idempotent `core` phase only.

Retry after merged owner-scoped source-ID verification fix (PR #192, main c8602de6a10c92f4ca9d5270cddfd5d9e80f6c83). Re-run the idempotent core import and validate exact source keys before writing the completion marker.
