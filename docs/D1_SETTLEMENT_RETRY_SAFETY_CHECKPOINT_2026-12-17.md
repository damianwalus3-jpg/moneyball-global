# Checkpoint: retry-safe D1 result settlement — 2026-12-17

## Baseline reviewed

- Canonical repository: `damianwalus3-jpg/moneyball-global`, production branch `main`.
- Previous production checkpoint: `docs/CHECKPOINT-FOOTYNOMAD-ESPN-D1-SETTLEMENT-2026-12-17.md`.
- PR #171 is merged as `f63f7eb26fd3e6d930bda4b00c0f24d479e2861d`.
- Previous checkpoint confirms successful CI (309/309 tests), Cloudflare deployment and all four D1 databases at 8/8 migrations.
- API-Football remains configured for its existing application tasks. The D1 result scheduler uses only FootyNomad and ESPN, with exact dual-source agreement required.
- The previous direct production health check around 17:10 Europe/Brussels reported `automatic_results_sync=null`; this was before the first recorded cron execution. No real coupon settlement was proven by that check.

## Defects found in the main-branch code review

1. The scheduler persisted a verified result and marked the match terminal before all prediction-shard, coupon-leg and coupon-finance reconciliation writes had completed. A later write failure could leave a terminal match with partially settled dependent records; the next cron would then skip it.
2. Prediction reconciliation selected only `settlement_status='pending'`. After a partial shard update, a retry could not recover the already-settled prediction outcome needed to complete a still-pending coupon leg.
3. Coupon reconciliation discovered only pending legs. If some leg writes succeeded and a later batch failed, the next cron could miss the linked coupon because its match legs were already terminal.
4. Abandoned fixtures were checked as void but were written as `cancelled`, losing the actual terminal reason.
5. ESPN competition mapping could return no league for a due fixture without surfacing the mapping gap in scheduler diagnostics.
6. README still described a stale 75% coupon threshold, although the active code and current coupon checkpoints enforce strictly greater than 65%.

## Changes prepared on an isolated branch

Branch: `fix/d1-results-settlement-retry-20261217`

- Add tested helper to resolve an outcome from either an existing terminal prediction status or the verified result; existing `won/lost/void` states are preserved, and only pending predictions are written.
- Update predictions across main and prediction shards by reading all predictions for the match, but only changing rows still pending.
- Persist the verified match result first, then mark the match `finished/postponed/cancelled/abandoned` only after all dependent prediction, coupon-leg and finance reconciliation operations succeed. A failed operation leaves the match retryable.
- On replay, read all coupon legs for the match, use prior terminal leg states to recover affected coupon IDs, update only pending legs, and reconcile every related coupon.
- Count unique settled prediction IDs across D1 stores to avoid duplicate summary counts.
- Preserve `abandoned` as its own terminal match state and exclude it from later due-match queries.
- Report unsupported ESPN competition mappings as provider diagnostics (partial run), rather than silently treating that coverage gap as a clean source run.
- Align README's automatic MAIN/MEGA/JACKPOT description with the enforced >65%, EV >= +3%, fresh pre-match odds rule.

## Safety / finance invariants preserved

- No result is accepted without FootyNomad + ESPN agreement on the same unique match, Brussels date, normalized teams, kickoff tolerance, terminal state and score (or exact void reason).
- No guessed or one-source scores; unresolved matches and legs stay pending.
- API-Football key, transport, relay and existing application tasks are not removed or repurposed.
- Coupon €5 virtual stake, MAIN/MEGA/JACKPOT leg rules, strict >65% threshold and EV >= +3% gate are unchanged.
- Coupon payout and bankroll writes continue to use the existing D1 batch and unique coupon-return protection; PAPER remains outside official accounting.
- No production records, historic coupons, predictions or bankroll balances were modified during this code work.

## Validation state at checkpoint creation

- The branch compares as 7 commits ahead of `main`, 0 behind.
- The three settlement source/test files and README were fetched back from GitHub and checked for the intended changes.
- New helper tests cover terminal outcome replay, pending-only calculation and distinct postponed/cancelled/abandoned mapping.
- Local tests have not been executed in this session. A pull request and GitHub CI are still required.
- This branch has NOT been merged or deployed at checkpoint creation.
- The production cron's first real run remains unverified. The current tool session could not retrieve a fresh Worker health response; do not infer a cron result from this code review or from green CI/deploy.

## Next steps

1. Open a PR from this branch to `main`; inspect GitHub CI, tests, TypeScript, build and Wrangler checks. Fix any reported failure before merge.
2. Merge only after required CI succeeds; verify the exact merge commit's Cloudflare deployment workflow and four D1 database checks.
3. After the updated Worker deployment, read `/api/d1/health` after a scheduled cron boundary and inspect `automatic_results_sync` including `scheduled_at`, `completed_at`, `status`, `summary.result_sources`, `due_matches`, `dual_source_confirmations`, `verified_results_saved`, `predictions_settled`, `coupons_settled`, and `provider_errors`.
4. A run with `due_matches=0` proves only that the scheduler executed. For a real settlement, inspect the exact match, verified result, predictions, coupon legs, coupon status and exactly one return transaction in bankroll.
5. Perform the authenticated Android coupon-history/bankroll check when user session is available. Do not claim end-to-end settlement before a real completed match proves it.

## Handoff rule

Continue from this checkpoint and the existing PR #171 checkpoint. Do not repeat PR #171, do not change provider responsibilities, do not change coupon thresholds, and do not claim first-cron success without the persisted production run and linked settlement evidence.
