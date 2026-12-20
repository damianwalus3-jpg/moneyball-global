# CP — MEGA package-level hit-rate benchmark
Date: 2026-12-20 (Europe/Brussels)

## User objective
Improve the actual success rate of automatically generated Moneyball coupons, not merely increase the number of predictions. Report real completed outcomes and do not claim a hit-rate improvement without a chronological test.

## Production changes confirmed before this benchmark
- PR #336 merged: removed unsupported `page` query parameter from API-Football `/leagues?season=YYYY`; one season catalogue is returned in one request. Existing API cooldown and request budget remain in force.
- PR #337 merged: distinguish explicit API per-minute throttling (30-minute retry) from other rate-limit errors (12-hour retry); ordinary provider failures retain 6-hour retry.
- PR #339 merged: expose saved browser odds cursor, page X/Y and API daily/minute quota state; disable no-op continuation while provider quota is blocked. The cursor is retained for later resume.
- Main commit containing PR #339: `0eaed2150ad902fc72d5507cadb0f85dde227dfd`.
- CI #2705: SUCCESS. Cloudflare Deploy #1527: SUCCESS. Four production D1 databases verified ready with 16/16 migrations each. Health endpoint returned `ok=true`.
- A preliminary PR CI run failed due JSX syntax in the first #339 patch; corrected in the merge commit and confirmed by CI #2705 + Deploy #1527. Do not treat the failed preliminary run as an outstanding production failure.
- Result sync diagnostics still show partial operation, including TheSportsDB HTTP 429 and API-Football shared cooldown-state warnings. Archive progress after the new importer fix has not yet been confirmed from the owner's authenticated archive-status screen.

## Model decision
- Existing benchmark checkpoint `CP_COUPON_MODEL_ENHANCEMENTS_2026-12-19.md` used 11,259 archived fixtures/results and 1,472 chronological targets.
- Chronological split: development 883, validation 294, untouched holdout 295.
- Best development candidate was Poisson 730d + Dixon–Coles rho -0.03 (80.1% vs 79.8% development), but it was equal on validation (90.1% vs 90.1%) and worse on holdout (83.0% vs 83.4%).
- Temperature calibration and Elo candidates also failed the predeclared promotion gate.
- Decision: keep production Poisson 730d; do not activate unproven alternatives.

## New package-level test (benchmark-only branch)
Branch: `benchmark/three-leg-mega-package-selection-20261220`

- New helper: `server/utils/d1-coupon-package-backtest.ts`.
- New tests: `server/utils/d1-coupon-package-backtest.test.ts`.
- Integrates with `server/utils/d1-poisson-archive-backtest.ts` and exposes a separate MEGA package comparison in the Matches-page archive backtest report.
- Baseline mirrors the actual package order: first reserve the top three picks for MAIN, then use the next six unique eligible picks for two three-leg MEGA coupons.
- Candidate strategy prefers one pick per distinct league within each three-leg coupon across the entire remaining eligible pool after MAIN reservations, then fills remaining places by highest probability.
- Only picks strictly above 65% are considered. A day needs at least nine unique eligible fixtures (three MAIN reservations plus six MEGA legs); no fixture repeats within the simulated package.
- Package probability is the product of the three leg probabilities. A package wins only when all three historical selections win. Metrics include packages, wins, hit rate, mean predicted combined probability and Brier score.
- Chronological dates are split 60% development / 20% validation / 20% untouched holdout.
- Promotion gate requires at least 30 paired packages in both validation and holdout, higher hit rate in both blocks, and Brier no worse than 0.01 in either block.
- This remains read-only. It does not change model parameters, live coupon selection, bookmaker policy, P>65%, EV>=+3%, fresh quote requirement, no-repeat rules or €5 stake.
- Important limitation: public archive has no reliable historical bookmaker odds; this benchmark cannot recreate the EV +3% filter, six-hour quote freshness, exact historical bookmaker availability, final live coupon composition or ROI. Passing this benchmark would still require a fresh-quote shadow test before any live rollout.

## Verification pending
- PR and CI for the new package-level benchmark.
- Review actual production result of the report on the owner's authenticated Moneyball session.
- Do not claim improved production coupon hit rate until the report passes the chronological gates and future settled coupons corroborate it.
