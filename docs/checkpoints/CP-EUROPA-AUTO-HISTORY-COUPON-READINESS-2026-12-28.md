# CP — EUROPA automatic history completion for coupon generation

Date: 2026-12-28 (Europe/Brussels)

## Scope
EUROPA only. No GLOBAL code, data, settings, coupon history, bankroll, or settlement changes.

## Finding
The authenticated EUROPA page had the manual scan path configured to request per-team API-Football history when the EUROPA history option and the saved local API key were present. However, the automatic first scan of the day explicitly called `runD1DailyScan("europe", false)`, disabling that history request even though the EUROPA history option defaults to enabled.

This created a split between manual and automatic operation: an automatic scan could finish fixture/odds analysis without requesting the additional team-history batch, so it could not complete the same history-enrichment path that a manual scan used. The existing coupon gate correctly requires 10 verified prior matches per team and 55% coverage; this change does not bypass that gate.

## Change
- Automatic daily EUROPA scan now passes `includeTeamHistory: europeHistoryEnabled && apiKeySaved`.
- The effect now depends on `europeHistoryEnabled`, so the configured option is respected when the automatic scan is scheduled.
- The provider's existing local-key handling, pacing, quota cursor, circuit-breaker and history validation remain in force.
- Coupon generation still waits for the existing persisted scan-readiness and history-completion gates.
- Existing thresholds remain unchanged: 10 verified matches per team, coverage >=55%, calibrated P>65%, fresh confirmed prematch quote, EV >=+3%, and fixed €5 virtual stake.

## Expected operational effect
The automatic EUROPA scan will now perform the same optional per-team history enrichment as the manual scan when the option is enabled and a local API-Football key is saved. This should allow more fixtures to reach the existing history eligibility gate where provider data is available. It does not guarantee that every fixture becomes coupon-eligible or that hit rate/ROI improves.

## Data safety
- No production D1 rows were edited by this code change.
- No existing coupons, bankroll entries, quotes, predictions or settlements were rewritten.
- No thresholds were lowered.
- GLOBAL is untouched.
