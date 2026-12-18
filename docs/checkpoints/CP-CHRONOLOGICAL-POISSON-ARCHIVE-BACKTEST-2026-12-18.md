# CP — Chronological Poisson backtest: archive impact
Date: 2026-12-18

## Purpose
Measure whether the shared European season archive improves the Moneyball D1 Poisson engine, rather than treating a larger history count as proof of better predictions.

## Implementation on this branch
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

## Verification state
- Branch: `feature/chronological-poisson-archive-backtest`.
- PR, CI, production build and Cloudflare deployment are pending.
- No production deploy is claimed for the backtest endpoint or UI.
- The backtest runs only when a signed-in user presses the manual button. A user must run it after deployment to obtain real measured data.
