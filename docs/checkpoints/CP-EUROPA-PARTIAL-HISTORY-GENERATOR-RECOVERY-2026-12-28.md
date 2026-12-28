# CP — EUROPA partial-history coupon generator recovery

Date: 2026-12-28 (Europe/Brussels)

## User-visible diagnosis
The EUROPA scan could finish and report approved prediction types while the coupons recovery path still refused to run. The direct scan-response path had already been changed to treat browser team-history enrichment as optional, but the server's latest-scan readiness helper still required `history_complete=true`. That left the two generator triggers inconsistent: immediate generation could proceed, while the page-entry/recovery trigger stayed blocked until every optional history request completed.

The user's 2026-12-28 screenshots showed 50 analyzed European fixtures, 24 approved types, 202 history-related rejections, and an existing coupon list with 42 historical records. The screenshots alone do not prove which approved candidates passed all coupon-writer gates or whether a new coupon was saved.

## Change
- Keep the completed scan and exact bookmaker odds pagination as mandatory prerequisites.
- Treat the browser history supplement as optional for the generator recovery trigger.
- Preserve `history_complete` as a diagnostic field; it still reports whether the supplement finished.
- Keep GLOBAL Beta analysis-only scans blocked.
- Preserve all authoritative per-candidate and coupon-write checks: verified history minimum, model coverage, calibrated probability, exact fresh confirmed prematch quote, EV, kickoff, market mapping, duplicate protection and coupon-group rules.
- Add a regression test proving that a completed EUROPA scan with complete odds pagination and partial optional history becomes eligible for generator recovery, while partial odds and analysis-only scans remain blocked.

## Scope and preservation
EUROPA only. No GLOBAL behavior, coupon history, saved coupons, predictions, bankroll, settlements, stake or probability/EV thresholds changed.

## Release state
Implementation committed on branch `fix/europa-partial-history-generator-recovery-20261228`. CI and production deployment must be checked before calling this fix live.
