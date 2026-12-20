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

## Final verification — production deployment completed

- PR #341 merged and added the package-level MEGA benchmark to the authenticated archive-backtest report.
- PR #342 merged and fixed the diversification experiment to search the complete candidate pool after the three MAIN selections, rather than only the next six baseline MEGA candidates.
- Final PR CI #2715: SUCCESS. Main CI #2716: SUCCESS.
- Main commit: `193421bb871b2fb4b584c97d42e971f2b61eadd0`.
- Cloudflare production deploy #1529: SUCCESS. The deployment run also passed the read-only production SQL smoke tests and verified all four production D1 databases with 16/16 migrations each.
- Public production health after deployment: `ok=true`; main, predictions A, predictions B and odds databases each report `ready=true`, `migrations_applied=16`, `migrations_required=16`, no missing tables.
- Vercel free deployment quota remains exhausted, but it is not the production deployment path; Cloudflare is the deployed Worker.

## What this does — and does not — prove

- The code and diagnostic report are now on production. The benchmark remains measurement-only; the live scanner, Poisson 730d, MAIN/MEGA/JACKPOT selection, P>65%, EV>=+3%, current provider quote, no-repeat rule and €5 per coupon are unchanged.
- The latest public health snapshot still reports the 2026-12-20 12:00:46Z result-sync run as `partial`. It saved 91 verified results, but API-Football was skipped because the shared cooldown state returned `COOLDOWN_STATE_UNAVAILABLE`; TheSportsDB also returned HTTP 429 for some requests. This is not a new successful archive-import or coupon-settlement confirmation.
- The authenticated archive backtest has not been run/read in the owner's session from this environment. No real package-level development/validation/holdout counts or results have therefore been observed yet.
- Do not report a live coupon hit-rate improvement until the deployed MEGA package report shows sufficient paired samples and passes validation plus untouched holdout. Even then, confirm against future settled live coupons; public archive prices cannot reconstruct EV>=+3%, freshness, bookmaker availability or historical ROI.


## Production report identifier fix — pending

- A follow-up audit found that the first signed-ID correction was only present on the expanded benchmark branch; the authenticated production report helper in `main` still rejected negative but valid D1 fixture/league IDs.
- PR branch `fix/signed-d1-archive-ids-mega-backtest-20261220` changes validation to reject only zero/non-safe integers and adds a regression test with negative fixture and league IDs.
- This fix affects the report's archive input validation only. It does not change model predictions, coupons, thresholds, or bankroll.
- Pending PR CI, merge and Cloudflare production deploy.

## Corrected recency live-promotion gate — full archive run #41

- PR #345 corrects the legacy recency model promotion gate: development-selected 180/365/730-day candidates are now compared directly against `recency_730d` (the current production live baseline) on the same validation and untouched holdout samples. The equal-weighted-80 model remains only a descriptive comparator.
- Run #41 (`50626599856`) completed SUCCESS using read-only production D1 extraction, 11,259 archive results and 3,935 sampled targets (development 2,361; validation 787; holdout 787).
- Development selected the existing live baseline: `recency_730d`, 705/883 = 79.8%, Brier 0.1588.
- Validation selected the same live baseline: 265/294 = 90.1%, Brier 0.1009.
- Untouched holdout selected the same live baseline: 241/289 = 83.4%, Brier 0.1364.
- Corrected `coupon_live_promotion_gate`: **NOT PASSED** — development retained the live 730-day model. The previous apparent 365-day PASS compared against equal-weighted-80 and must not be used as evidence for production promotion.
- The separate 730-day model-enhancement gate also remained NOT PASSED; no temperature/Dixon-Coles/xG/Elo candidate was promoted.
- CI #2723 passed, and the archive-only benchmark run #41 passed. This PR changes benchmark reporting logic and workflow branch allowlist only; no live model or coupons changed.

## MEGA threshold sweep — expanded production archive run #46

- Run #46: `50628388725`, SUCCESS. CI #2729: SUCCESS.
- Read-only production D1 extraction: 11,259 archived fixtures/results, 3,935 chronological target fixtures, 8,024 history rows, no complete paired xG rows.
- Daily package simulation mirrors the live sequence: reserve the three highest probability unique fixtures for MAIN; split the next six into two three-leg MEGA packages. The sweep evaluates thresholds strictly above 65%, 70% and 75%; live remains unchanged at >65%.
- **P >65%:** development 88/176 = 50.0%; validation 32/52 = 61.5%; untouched holdout 26/40 = 65.0%. Supply: 134 of 271 eligible days had at least nine unique picks.
- **P >70%:** exactly the same package counts and outcomes as >65% in this historical sample. It did not change the actual MEGA package selection.
- **P >75%:** development 81/158 = 51.3%; validation 32/52 = 61.5%; untouched holdout 23/36 = 63.9%. Supply fell to 123 of 267 eligible days with nine unique picks.
- The >75% result is not a robust improvement: validation is unchanged and holdout is lower (63.9% vs 65.0%), with fewer packages; development Brier is worse (0.2561 vs 0.2542), although validation Brier is unchanged and holdout Brier is slightly better (0.2405 vs 0.2443). No threshold promotion gate is met.
- Across all blocks, >65% yielded 146/268 package wins (54.5%); >75% yielded 136/246 (55.3%). This descriptive pooled difference is not sufficient to override the validation/holdout decision.
- Decision: keep the live P >65% rule. Do not raise it to 70% (no selection effect in this sample) or 75% (no consistent validation/holdout improvement and lower supply).
- The test still cannot reconstruct actual historical quote freshness, EV >= +3%, bookmaker selection, or ROI because the archive has no historic prices. Treat these as model-only package proxies, not true live coupon settlement records.
