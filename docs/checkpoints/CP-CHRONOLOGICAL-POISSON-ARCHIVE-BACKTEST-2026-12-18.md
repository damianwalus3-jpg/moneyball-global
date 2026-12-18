# CP — Chronological Poisson backtest: archive impact
Date: 2026-12-18

## Purpose
Measure whether the shared European season archive improves the Moneyball D1 Poisson engine, rather than treating a larger history count as proof of better predictions.

## Production implementation
- New owner-authenticated read-only endpoint: `POST /api/d1/backtest/european-archive`.
- Manual button and report on the authenticated Matches screen: **Czy archiwum poprawia prognozy?**
- No new API-Football requests, no D1 writes, no prediction rows, no coupons, no bankroll changes, and no odds changes.
- Backtest target window: latest 180 days; maximum 200 targets and at most 8 target fixtures per archived league.
- Historical input: owner-verified result history plus shared archive results, limited to 240 days before each target kickoff.
- Both versions run through the same existing form summarizer, minimum 4 games per team, 55% model coverage and the same Poisson calculation.
- Baseline = owner-verified history only. Archive version = that same history plus deduplicated common archive results.
- Every target is scored only with results strictly before its kickoff. Target result itself, later results, results from other countries, incomplete scores and duplicate fixtures are rejected both by the bounded SQL query and by a second validation in the evaluator.
- Archive team matching supports original-case native-script tokens, normalized/transliterated aliases and country scoping; generic tokens without distinctive team identity are not used.
- Reports full-sample coverage and metrics, plus paired results on exactly the same target fixtures where both models had enough history.

## Quality metrics
- Top-probability 1X2 accuracy.
- Three-outcome multiclass Brier score.
- Log loss.
- Top-label expected calibration error (ECE).
- Sample-size label: small, moderate or large, based on the paired comparison count.
- Positive accuracy change means the archive version is more accurate. Positive Brier/log-loss/ECE improvement means the error metric decreased.
- The report explicitly states that no ROI, yield or historical EV claim is available because this test does not have historical bookmaker price snapshots.

## Deliberately unchanged
- Live Poisson formula, home advantage, model coverage gate, probability threshold and EV gate.
- Fresh confirmed pre-match odds, first-confirmed odds lock, coupon generation, stakes, settlement and bankroll.
- Existing archive import schedule and API-Football request budget.

## Test coverage added
- Paired walk-forward comparison on the same fixtures.
- Coverage-only improvement when baseline has no prediction (paired comparison remains unavailable).
- Explicit insufficient-data status when no archive history contributes.
- Bounded target and history query, 180-/240-day windows, maximum target/league/team limits.
- Target-score null rejection.
- Exact country, native-script matching, strict kickoff cutoff, cross-country rejection, unique head-to-head archive-use counting and duplicate protection.

## Verification and production deployment
- PR #289 merged to `main` on 2026-12-18.
- Production merge commit: `fea6010e2b80d2e66d408d79512e7fb61e2db6af`.
- PR CI: SUCCESS (run 50296250191); tests, TypeScript, build, cron verification and Wrangler dry-run all passed.
- Post-merge Moneyball CI: SUCCESS (run 50296470841).
- Cloudflare Workers production deployment: SUCCESS (run 50296470874).
- Production health-check after deploy: 4/4 D1 databases ready; each has 11/11 migrations and no missing tables.
- Public login route `/login?redirect=%2Fmecze` and `/api/d1/health` were checked after deployment.
- No production backtest has been run through an authenticated user session yet. The user must sign in, open Mecze and press **Uruchom backtest** to calculate real archive-impact metrics.
- Backtest is manual and read-only; it does not write predictions, coupons, bankroll entries or odds.
