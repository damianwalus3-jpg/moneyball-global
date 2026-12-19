# Checkpoint — experimental recency-weighted Poisson validation

Date: 2026-12-19 (Europe/Brussels)
Repository: `damianwalus3-jpg/moneyball-global`
Base: `main` at `d927d500767bf50d8c00017639d9755607f66ceb`
Branch: `feat/recency-poisson-validation-20261219`

## Audit confirmed before changes

- The production D1 scan already requests the shared European archive and merges it with owner-verified match results.
- The live scan explicitly passes `EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM = 80` into `summarizeTeamForm`; it is not limited to ten matches.
- The archive starts at 2025-01-01. The summarizer excludes every result at or after the target kickoff.
- The current Poisson calculation uses ordinary equal-weight goal averages and directly trusts venue-only averages even when there are few venue observations.
- The existing production backtest compares 10 versus up to 80 matches, but did not yet compare time-decayed estimates against the equal-weight 80-match baseline.
- Existing Moneyball rules remain unchanged: probability >65%, EV >=+3%, confirmed pre-match odds, €5 virtual stake; no real bets.

## Experimental candidate

The changes add an opt-in model-calculation option, not a live-scan default:
- exponential recency weights with half-lives 180, 365 and 730 days;
- venue-specific attack/defence averages shrunk toward the same team's overall rate, with prior strength 4 effective matches;
- same target kickoff cut-off and same 80-match history cap;
- a paired chronological backtest comparison against the equal-weight 80-match baseline on exactly the same target fixtures.

The current production scan keeps its existing equal-weight Poisson settings until measured evidence justifies a switch. This avoids introducing an unvalidated half-life into live coupon selection.

## Tests added

- Synthetic team-history test that confirms recency weighting reacts more strongly to recent performance.
- Invalid decay configuration falls back to the equal-weight baseline.
- Archive backtest test checks all three half-life candidates and confirms they use the same paired target sample.

## Verification required

- Moneyball PR CI must pass unit tests, TypeScript, build, and Wrangler dry-run.
- Production authenticated backtest must be run from the Matches screen to obtain real archive-impact metrics.
- Use Brier and log loss as primary probabilistic quality measures; accuracy alone is insufficient.
- Do not enable a candidate for live scans unless it improves out-of-sample results on a sufficiently large, paired chronological sample and does not materially worsen calibration.
- No production D1 writes, historical coupon/odds/bankroll changes, new paid services, API keys, or schema migrations are introduced.
