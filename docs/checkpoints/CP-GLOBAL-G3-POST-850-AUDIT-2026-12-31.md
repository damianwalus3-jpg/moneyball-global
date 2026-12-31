# MONEYBALL GLOBAL — Stage 3 checkpoint after PR #849/#850 and G3/G4/G6 audit

Date: 2026-12-31
Branch base: `main`
Base commit: `c6dd912d8a8396aadb1326646af444b715aa3360`

## Deployed engineering work

- PR #850 merged: transient OddsPapi historical rate-limit, HTTP 429/5xx and network failures now persist a bounded retry time; the import cursor is retained. Non-transient account/plan failures are not retried. PR CI #4749 passed.
- PR #849 merged: exhaustive invariant tests cover bookmaker catalogue sizes 1–300 and enforce the per-Cron historical request cap with resumable batches. The importer cadence documentation now matches the five-minute history scheduler. PR CI #4750 passed.
- Main CI #4752 passed on `c6dd912d8a8396aadb1326646af444b715aa3360`.
- Cloudflare Worker production deployment #2097 passed on the same commit.

## Official post-deploy audit results

### G3 — business gate remains blocked

- Owner G3 audit #106 / run `52974932132`, generated `2026-12-31T13:41:03.560Z`: report COMPLETE, diagnostic-only; source rows 3,252, no truncation; shared archive history 1,225 rows, COMPLETE.
- Chronological targets: development 1,081, validation 361, untouched holdout 361; forecasts evaluated 364/304/317.
- Market-comparison evidence: 169 fixtures (52 validation, 117 holdout); 995 complete bookmaker triplets. Development targets with historical market quotes: **0**.
- Validation model vs market: Brier 0.597337 vs 0.583911; log loss 1.004424 vs 0.986851. Holdout model vs market: Brier 0.626744 vs 0.589412; log loss 1.040591 vs 0.984795. Holdout differences exceed current G3 limits. No challenger promoted.
- OddsPapi remains deferred until `2027-01-01T00:00:00Z` (01:00 Europe/Brussels); no provider discovery or historical quote request has yet been made. The automated five-minute history scheduler is deployed; it must only advance through the configured secret, free-plan check, monthly discovery reserve, exact fixture matching and three-second provider pacing.
- OddsRelay has completed its archive, but its archive begins `2026-11-16`; it cannot supply the development slice (all 1,081 development targets precede that floor). It has 209 mapped and 316 unmapped targets, 5,412 quotes saved and 902 complete provider triplets. These counts do not constitute development market coverage.
- TipsAudit has no exact fixture candidates; no quotes imported.

### G4 — PASS (availability only)

- Audit #383 / run `52974932088`, generated `2026-12-31T13:41:15.563Z`: 9 scheduled GLOBAL fixtures in the seven-day horizon, 5,136 fresh valid quote rows, 67 bookmakers and 325 complete fixture/provider/bookmaker 1X2 triplets. 48 stale quote rows rejected.
- G4 does not prove positive expected value or profitability. Each selection still needs its exact fresh quote and EV >= +3%.

### G6 — BLOCKED

- Audit #315 / run `52974932062`: zero official GLOBAL coupons, zero verified dual-source coupon results and zero settlements in the last 24 hours.
- Zero accounting mismatches with zero settlement records is not a pass. No synthetic coupon, result or ledger/settlement record may be created.

## New G3 audit diagnostic in this checkpoint

- Added `oddspapi_historical_archive_floor` and per-split counts for targets on/before the provider's documented `2026-01-01` history floor.
- This is a feasibility diagnostic only. A target date inside the archive window is not proof that OddsPapi has the exact fixture, bookmaker or complete pre-kickoff 1X2 history.
- The diagnostic does not change chronological splits, sample minima, model thresholds, EV, coupon rules or write guards.

## Progress accounting

Stage 3 engineering readiness: **70.00% (70% rounded)**.

Workstream ledger (equal-weight mean):
- Archive history / D1 optimization: 100%
- OddsPapi discovery/importer/scheduler readiness: 85% (raised from 80% after the backoff + exhaustive batch safeguards were merged, CI-verified and deployed)
- G3 diagnostics/reporting: 100%
- Model fit/tuning: 35%
- G4 fresh prematch odds: 100%
- G6 coupon/settlement evidence: 0%

Mean: `(100 + 85 + 100 + 35 + 100 + 0) / 6 = 70.00%`.

This is engineering progress, **not Stage 3 business acceptance**. G3 and G6 remain blocked. GLOBAL automatic coupon generation remains disabled. No model or coupon threshold was weakened and no financial records were modified.

## Next acceptance criteria

1. After the OddsPapi quota reset, verify the live Worker can perform the account/free-plan check and the bounded discovery windows; verify exact owner fixture mapping and real pre-kickoff 1X2 timestamps before accepting any imported quote.
2. Require at least 30 distinct development fixtures with complete timestamp-valid market evidence before market-aware tuning.
3. Tune challengers on development only; keep validation and untouched holdout frozen. Require the existing Brier, log-loss and ECE limits against both baseline and market.
4. Keep G4 exact-quote freshness and EV >= +3%.
5. Establish G6 only through an actual controlled GLOBAL coupon lifecycle, independently verified results and exactly-once settlement; never synthesize entries.
