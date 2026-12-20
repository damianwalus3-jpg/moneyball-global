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

## Full production archive MEGA benchmark execution

- Added package-level output to `scripts/d1/production-european-archive-model-backtest.ts`: report Development / Validation / untouched Holdout baseline vs league-diversified package hit rates, paired package counts, wins, Brier and sample sufficiency.
- The report also emits the structured `full_sample.coupon_package_comparison` in the workflow logs.
- Added allowlisted push branch `bench/mega-package-hit-rate-20261220` to `.github/workflows/league-strength-archive-benchmark.yml`. Pushing this branch triggers the existing read-only Wrangler extraction from the production D1 public archive using repository-managed Cloudflare secrets, then runs the chronological benchmark. No secrets are copied into source or chat.
- The simulation still has no bookmaker quotes and cannot reconstruct EV >= +3%, quote freshness, exact live bookmaker approvals or ROI. It is a historical probability/package-selection proxy.
- Run result is pending. Do not report any hit-rate percentage or promotion status until the workflow log prints the package-level metrics.


## Benchmark extraction correction — signed archive identifiers

- The first full production benchmark run successfully read 11,259 archived fixtures/results, 1,472 targets and 8,024 history rows, but reported zero MEGA-eligible days.
- Inspection of the actual D1 rows shows fixture and league IDs can be negative safe JavaScript integers (for example the archive sample contains negative fixture_id and league_id values).
- The package helper incorrectly assumed IDs must be positive, dropping every production target before date grouping. This is a benchmark-only validation bug; it did not affect the live generator or stored coupons.
- The helper now accepts any non-zero safe integer identifier, positive or negative. A regression test uses negative fixture and league IDs to mirror production D1.
- The first zero-package run is invalid and must not be interpreted as a real hit-rate result. Re-running the full production archive-only workflow after this correction.


## First valid MEGA package proxy result — 1,472 targets

Workflow run #38 completed successfully after allowing signed negative D1 IDs. The first valid package-level run was still underpowered for promotion:

- Archive input: 11,259 completed results; 1,472 chronological targets; 8,024 rows available as candidate history.
- 125 dates had at least one qualifying pick; only 50 dates had the nine unique picks needed to construct the three MAIN + six MEGA supply.
- Development: baseline 33/62 packages = 53.2%; league-diversified 31/62 = 50.0% (−3.2 pp).
- Validation: 14/18 = 77.8% for both variants (0 pp); Brier improved from 0.2085 to 0.2012.
- Untouched holdout: baseline 9/20 = 45.0%; league-diversified 11/20 = 55.0% (+10 pp); Brier improved from 0.2572 to 0.2446.
- Promotion gate: NOT PASSED because validation and holdout each had fewer than 30 paired packages. This is not a proven improvement; the development result was worse and the later-block samples were too small.
- Historical prices are absent; this is a P-only package proxy, not a reconstruction of current EV/fresh-quote approval or ROI.

## Expanded sample rerun

- New branch: `bench/mega-package-hit-rate-expanded-20261220`.
- The read-only SQL target sample is expanded from max 32 to max 96 finished targets per league-season and from 1,600 to 5,000 targets overall. The full completed archive history remains strictly pre-kickoff-filtered in the model.
- The expansion is intended to increase the number of dates with at least nine eligible fixtures and obtain at least 30 paired MEGA packages in both validation and untouched holdout.
- No live scanner, coupons, model settings, stakes or bankroll records are changed.
