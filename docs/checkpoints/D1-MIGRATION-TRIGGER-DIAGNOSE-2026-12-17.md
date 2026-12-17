# D1 migration diagnostic trigger

This marker branch intentionally invokes only the `diagnose` phase of `.github/workflows/d1-data-migration.yml`. The diagnostic opens a read-only PostgreSQL transaction, checks source ownership and samples row counts. It does not export records, write to D1, or modify Supabase.

Diagnostic trigger dispatched from the merged `main` workflow configuration.
