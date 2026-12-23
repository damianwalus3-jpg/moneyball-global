# GLOBAL G4 post-scan audit trigger — 2026-12-23

This is a documentation-only trigger commit on the pre-existing G4 audit branch.
It exists only to start the existing `.github/workflows/global-prematch-odds-g4-audit.yml`
after the user's authenticated Android GLOBAL scan (17:58 Europe/Brussels).

Scope:
- Read-only SELECT against the production `moneyball-provider-odds-db` D1 binding.
- Uses the exact audit SQL and TypeScript script whose blob SHAs match `main`
  at the time of this trigger.
- No D1 writes, no fixture edits, no coupon generation, no settlement, and no
  change to the `GLOBAL_COUPON_GENERATION_ENABLED` safety flag.
- The result is a point-in-time operational quote/freshness gate, not a
  profitability claim.

The scan's 1,435 imported quote rows are not assumed to be eligible. The audit
must independently validate today's scheduled GLOBAL fixtures, canonical match
IDs, provider fixture IDs, bookmaker, mapped market/selection, prematch status,
and capture/provider-poll/price timestamp freshness.

The 17:58 scan predates the 18:18 PR #514 production rollout. PR #514 adds exact
model-market quote/EV counters to the next scan report; this audit independently
checks the quote rows already imported by the earlier scan.
