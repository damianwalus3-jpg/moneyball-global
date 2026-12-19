# Checkpoint — paced European archive Cron

Date: 2026-12-19 (Europe/Brussels)

## Problem and evidence

The production Matches screen showed 689 OpenFootball fixtures across three completed league-season rows, while API-Football still showed zero imported league-seasons and zero fixtures. The API catalogue rows existed in the queued state. The public production health endpoint confirmed that the Worker has a server-side API-Football key configured and that all four D1 databases were ready with 13/13 migrations.

The archive worker previously ran only at `5 * * * *` and could perform up to four provider requests in one invocation. OpenFootball runs four times per hour. This made the provider archive appear idle for long periods and concentrated requests into one hourly execution.

## Change on branch

Branch: `fix/archive-cron-pacing-20261219`

- API-Football archive Cron is now `5,20,35,50 * * * *` (four evenly spaced executions per hour).
- Each invocation now makes at most one API-Football request.
- The daily upper budget remains exactly 96 archive requests: 1 request × 4 runs/hour × 24 hours.
- The Worker plugin and schedule verifier use/check the same Cron value.
- Added a unit test for the 96-request/day invariant.
- Updated the Polish UI text: API-Football runs every 15 minutes; OpenFootball imports up to 3 files per run, four times per hour (up to 12 files/hour).

No model formula, odds, selection thresholds, coupon rules, bankroll data, imported rows, or prediction history were changed.

## Verification still required

- Run repository CI, unit tests, TypeScript, production build, Cron bundle verification and Wrangler dry-run.
- Review PR and merge only after required checks pass.
- Confirm the Cloudflare deployment succeeded and that API-Football catalog status advances from queued to complete/error with visible diagnostics.
- Confirm actual imported API-Football fixtures and continued OpenFootball cursor progression in production D1.
- Run a chronological paired backtest before claiming any prediction-quality improvement.

## Production data at checkpoint

The user screenshot showed 689 OpenFootball matches with goals across 3 league-season rows. This count is a live screenshot observation, not a complete archive total. API-Football remained at zero in the screenshot; that is not claimed to be fixed until the new Cron is deployed and production rows are verified.
