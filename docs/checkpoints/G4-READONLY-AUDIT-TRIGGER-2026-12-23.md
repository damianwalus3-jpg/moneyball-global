# GLOBAL G4 read-only audit trigger — 23 Dec 2026

This documentation-only commit intentionally triggers the repository's existing read-only workflows on this branch:
- `.github/workflows/global-prematch-odds-g4-audit.yml` reads production provider-odds rows using its SELECT-only SQL and uploads a report artifact.
- `.github/workflows/global-public-archive-model-backtest.yml` repeats the public-archive research benchmark; its report is research-only and is not owner-verified G3.

No application source, secrets, production records, coupon rows or settlement state are modified by this trigger.
The G4 artifact must be reviewed before claiming the production odds gate passed.
