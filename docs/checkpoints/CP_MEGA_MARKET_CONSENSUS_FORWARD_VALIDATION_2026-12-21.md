# CP — MEGA market consensus and package validation

Date: 2026-12-21 (Europe/Brussels)
Merged PR: #381
Merge commit: `ce0336bace6a6038284d2f1d1098ab5263df75bd`
Branch: `fix/complete-market-consensus-snapshots-20261221`

## Goal

Add a trustworthy path to measure whether market-informed ranking can improve complete MEGA package hit rate. This change adds evidence collection and shadow backtesting; it does not claim that coupon accuracy has already improved.

## Snapshot integrity

- Market snapshots are created only when the scan caller explicitly confirms `api_football_odds_complete === true`.
- At least two distinct bookmaker brands must supply complete, valid market vectors.
- The contributing bookmaker captures must be synchronized within 15 minutes.
- The no-vig market probability, bookmaker count, capture time, synchronization spread, method and exact fixture kickoff are stored with the prediction.
- A missing snapshot may be backfilled on a frozen prediction only after a complete scan.
- Existing snapshots are preserved and never overwritten.
- Snapshots captured after prediction creation or kickoff, malformed snapshots, and suspended or stale quotes are excluded from evaluation.

## MEGA package-level shadow backtest

The Statistics endpoint now evaluates four ranking strategies on the same settled candidate pool:

1. Moneyball model probability.
2. No-vig bookmaker fair probability.
3. 50/50 blend of model and market probability.
4. Conservative minimum of model and market probability.

The replay reserves the three highest model-probability unique fixtures for MAIN, then builds two MEGA packages from six unique remaining fixtures, with three legs per package. It evaluates complete package outcomes, not just individual-leg hit rates.

The time split is chronological 60/20/20 (development, validation, untouched holdout). A reviewable sample requires at least 30 MEGA packages in validation and 30 in holdout. The report's live promotion flag is permanently false.

## Single-pick forward validation

A separate paired report compares the highest-probability approved Moneyball pick per fixture against the corresponding saved bookmaker market probability on the same fixtures. It reports hit rate, Brier score and log loss for the chronological 60/20/20 windows, requiring at least 30 fixtures in both validation and untouched holdout.

## Live policy

No active coupon-selection policy was changed:
- Poisson probabilities and model version.
- P > 65% and EV >= +3% qualification.
- Bookmaker priority, quote freshness and frozen odds.
- MAIN, MEGA and JACKPOT generation.
- Stakes, bankroll and settlement rules.

No ranking strategy is promoted automatically. Historical matches without real pre-match bookmaker snapshots are not assigned invented odds or market probabilities.

## Verification

PR #381 full Moneyball CI: SUCCESS.
- Unit tests: 714 passed.
- TypeScript: PASS.
- Production build: PASS.
- Generated Cloudflare cron/scheduled handler verification: PASS.
- Wrangler Worker bindings dry-run: PASS.

Post-merge main CI: SUCCESS.
Cloudflare Workers deployment: SUCCESS.
Read-only production SQL smoke tests for archive backtest: SUCCESS.
All four production D1 databases and 17 migrations: verified successfully.

## Next steps

- Run a complete authenticated scan with explicit complete odds pagination.
- Confirm new snapshots appear only for eligible pre-match markets with at least two synchronized bookmakers.
- Let future fixtures settle and accumulate enough validation/holdout packages.
- Compare all four strategies on the real paired sample. Promote a change only if it improves complete-package hit rate and does not materially worsen Brier/log-loss on both validation and untouched holdout.
