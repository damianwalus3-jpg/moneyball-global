# D1 core import trigger

This operations branch selects the `core` phase of `.github/workflows/d1-data-migration.yml`. The user explicitly requested migration. The existing exporter is read-only against PostgreSQL; destination writes are bounded, idempotent, row-count checked and foreign-key checked. This phase imports the operational records into `moneyball-global-db` only.

Retry after the prior queued run was cancelled; this push selects the same idempotent `core` phase only.
