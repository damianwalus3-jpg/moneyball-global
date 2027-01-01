# MONEYBALL — autonomous maintenance mandate and verified baseline

Date: 2027-01-01
Repository: `damianwalus3-jpg/moneyball-global`
Base branch: `main`
Baseline commit reviewed: `2b58335e26d2d2c43d33153e5bd44430c44e2093`

## Owner authorization and operating mode

The owner explicitly authorized ChatGPT to take the technical lead for ongoing MONEYBALL development and to independently select and execute improvements considered necessary for quality, reliability, correctness, maintainability and user experience.

Within available repository, CI and deployment permissions, the assistant may:
- inspect project documentation, checkpoints, implementation, tests, production-safe diagnostics and CI evidence;
- choose the next technical priority without asking the owner to describe every defect;
- implement changes on isolated feature/maintenance branches;
- add regression tests and update technical documentation/checkpoints;
- open pull requests, review CI evidence, fix regressions, and merge/deploy when all required safeguards pass;
- continue with the next independently identified task and report verified outcomes.

This authorization does not imply continuous background execution between chat turns. It does not grant permission to access or disclose secrets, buy services, create new paid API commitments, place real-money bets, or weaken security/financial controls.

## Mandatory safeguards

- Keep the existing MONEYBALL GLOBAL application, repository, Cloudflare Worker and D1 databases. Do not create a replacement app or production database.
- Preserve owner isolation, session security, authentication and least-privilege access.
- Never expose or commit API keys, tokens, cookies, passwords, recovery codes or account-private records.
- Never delete, reset, truncate, overwrite or destructively migrate production data. Preserve Supabase as the legacy rollback path until documented cutover requirements are met.
- Keep the application virtual/paper only; never place real-money bets.
- Preserve the strict probability, EV, stake, bookmaker quote validation, immutable quote evidence, settlement and bankroll rules. Do not weaken a gate to increase coupon count or make an audit green.
- Never fabricate fixtures, history, xG, odds, lineups, results, probabilities, coupons, settlements, payouts or financial ledger entries.
- Keep GLOBAL G3/G4/G6 approval requirements intact. Workflow execution success is not the same as a business gate PASS.
- Work from Android-compatible, cloud-based workflows. Do not require the owner to use a desktop or self-hosted runner.
- Use a feature branch and PR; keep `main` buildable. Run the relevant tests, TypeScript checks and production build. Verify Cloudflare deployment separately from GitHub CI.
- Do not claim production end-to-end acceptance without the required authenticated Android/account-level checks.
- Do not change whole-product completion percentages unless a reproducible project-wide calculation and verified evidence support the change. Stage-specific percentages must be labelled as such.

## Baseline verification at authorization

- Repository is accessible with push/admin permissions; default branch is `main`.
- Latest reviewed main commit: `2b58335e26d2d2c43d33153e5bd44430c44e2093`.
- Moneyball CI run `53212069901`: SUCCESS.
- Cloudflare production deploy run `53212070030`: SUCCESS.
- Owner G3 read-only audit run `53212310495`: workflow SUCCESS; business gate `BLOCKED_MODEL_OR_SAMPLE`.
- Production G4 run `53212310473`: workflow SUCCESS; business gate `PASS` for the checked upcoming-fixture window (7 fresh fixtures with complete 1X2 triplets; 0 scheduled GLOBAL fixtures on the Brussels current date at that instant).
- Production G6 run `53212310520`: workflow SUCCESS; business gate `G6_BLOCKED` because no official GLOBAL coupon, no verified dual-source GLOBAL result and no official GLOBAL settlement existed in the last 24 hours.
- The latest G3 report contained 1,803 owner-verified historical fixtures, 1,225 shared-archive rows loaded, and quote coverage of 152 development, 99 validation and 139 untouched-holdout targets (208 market-comparison fixtures total; 1,663 complete bookmaker triplets). The G3 business gate remained `BLOCKED_MODEL_OR_SAMPLE`.
- On the same quote-matched validation sample (n=87), model Brier/log-loss were 0.609584 / 1.021352 versus market 0.588714 / 0.993371. On untouched holdout (n=121), model was 0.628832 / 1.044285 versus market 0.597065 / 0.994714. Both partitions remain outside the established model-vs-market tolerances; no challenger or market blend is approved for live promotion.
- The scheduled G3 Worker log diagnostic run `53212111607` failed at the Cloudflare Observability telemetry API with HTTP 403. This indicates that the current credential cannot execute the log query; it does not prove that the G3 Worker or scheduler itself failed.
- Cloudflare's current API documentation lists `Workers Observability Read` as an accepted token permission for the telemetry query endpoint; the account's token permissions cannot be changed or verified from this repository session. No secret was read or modified.

## First autonomous maintenance task

Improve the G3 log diagnostic so that an Observability permission failure:
1. produces a bounded, sanitized JSON artifact instead of leaving no diagnostic artifact;
2. states explicitly that the query was not executed and that G3 health is therefore unknown;
3. identifies the narrow read-only permission needed, without asking for or exposing any credential;
4. adds a regression test for HTTP 403 handling;
5. remains a failed diagnostic until access is corrected — never report the diagnostic as PASS merely because an artifact was written.

The owner may need to add the documented read-only Observability permission to the existing GitHub Actions Cloudflare token. No token value should be pasted into chat or committed.

## Progress accounting

This checkpoint records the authorization and starting baseline only. It does not award a whole-product completion percentage, does not mark Stage 3 complete, and does not approve the GLOBAL coupon generator.


## First autonomous maintenance task — implementation prepared

Branch: `ops/autonomous-maintenance-and-g3-observability-20270101`

Changes prepared on the maintenance branch:
- `scripts/d1/query-global-g3-scheduler-logs.py` now writes a sanitized `PERMISSION_DENIED` report and GitHub step summary when Cloudflare returns HTTP 403. The report states `query_executed=false`, `diagnostic_available=false`, and that G3 scheduler health is unknown.
- The diagnostic still exits unsuccessfully on HTTP 403. An unavailable diagnostic cannot be mistaken for a healthy scheduler or a PASS gate.
- `scripts/d1/test_query_global_g3_scheduler_logs.py` adds a regression test that verifies the report, summary and absence of the test credential from the artifact.
- `.github/workflows/global-g3-worker-log-diagnostic.yml` runs the regression test before querying Cloudflare.
- CI, TypeScript, build and deployment verification for this maintenance PR are pending. No production data, secrets, betting thresholds or finance rules were changed.
