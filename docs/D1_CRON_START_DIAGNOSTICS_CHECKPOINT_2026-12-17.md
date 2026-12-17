# Checkpoint: D1 Cron execution observability and bundle wiring — 2026-12-17

## Runtime evidence reviewed

- Production repository: `damianwalus3-jpg/moneyball-global`, branch `main`.
- PR #171 result-provider separation is merged and deployed.
- PR #172 retry-safe result settlement is merged and deployed.
- Latest production Worker at the start of this work: `ae5dcaef-ca0d-4e71-b927-1a694e774e7b`.
- Production D1 health read at **17:30:35 Europe/Brussels, 2026-12-17** (after the scheduled 17:30 boundary) returned:
  - `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`.
  - `api_football_key_configured=true`, `api_football_transport="direct"`.
  - `result_providers=["FootyNomad","ESPN"]`.
  - `result_provider_policy="dual-source-agreement-required"`.
  - All four D1 DBs ready, 8/8 migrations, no missing tables.
  - `automatic_results_sync=null`.
  - `mode="parallel-shards-readiness-only"`, `production_cutover=false`, `user_data_migrated=false`.
- Therefore there was no persisted scheduler run to inspect at that time. The cron invocation itself was not proven; nor can this read alone establish whether it was never invoked or still in progress.
- Important correction: `mode="parallel-shards-readiness-only"` is a literal constant in `server/routes/api/d1/health.get.ts`; it describes the D1 shard/readiness mode and is not a runtime measurement of whether Cloudflare Cron fired. Do not treat this field by itself as proof that the cron is disabled.
- Existing code in `src/server.ts` wrote the run-history row only after the entire result-sync completed. Thus health could remain `null` during execution and there was no durable marker for a started-but-incomplete invocation.

## Changes prepared on isolated branch

Branch: `fix/d1-cron-runtime-observability-20261217`

1. The Worker `scheduled()` handler now inserts a durable `status="running"` row in `moneyball_result_sync_runs` before invoking provider/network work.
2. It updates that same row with completion time, final status, result counts, provider errors and summary after the synchronizer returns.
3. The handler awaits the run promise directly so Cloudflare records the scheduled invocation outcome; failure to create/update/cleanup the durable run record is surfaced as a scheduled-handler error instead of being silently swallowed.
4. Added a unit test that checks the start record is persisted before the due-match query and that a no-due run updates the same record to `success`.
5. Added `scripts/verify-cloudflare-cron-bundle.mjs`, which inspects Nitro's generated `.output/server/wrangler.json` and built JavaScript to require:
   - the `*/30 * * * *` Cron Trigger in generated Wrangler config;
   - a Worker main entry that includes the `scheduled` handler;
   - the bundled D1 results-sync code and FootyNomad/ESPN markers.
6. Added the generated-bundle validation step to both CI and Cloudflare deploy workflows after the build and before dry-run/deploy.

## Unchanged invariants

- API-Football key, transport, relay and existing application tasks remain untouched.
- The D1 results scheduler continues to use only FootyNomad and ESPN; both must agree.
- No manual result writes, coupon settlements, bankroll transactions or historic data edits were performed.
- Coupon probability remains strictly >65%, EV >= +3%, fixed €5 virtual stake and the existing MAIN/MEGA/JACKPOT rules.
- PR #172 retry-safe settlement code remains intact.

## Validation state

- Source, test, workflow and bundle-check changes are saved on the isolated branch.
- CI, TypeScript, unit tests, production build and the new generated-bundle check have not yet been run for this branch.
- No PR has been opened and no deployment has been made from this branch at checkpoint creation.
- The 17:30 production run remains unverified until a fresh health read shows a `running` or completed `automatic_results_sync` record.

## Next steps

1. Inspect the branch diff and fix any static/type/test issues.
2. Open PR and require GitHub CI, including the new generated Cron bundle validation.
3. Merge only after CI passes; confirm the latest Cloudflare deploy and all four D1 readiness checks.
4. Read production `/api/d1/health` after the next cron boundary:
   - `null`: no run-start record was persisted; inspect generated cron wiring and Cloudflare Cron Past Events/logs.
   - `status="running"`: the scheduled handler started; inspect Cloudflare logs and wait for completion without starting another sync manually.
   - `success/partial/blocked`: inspect `summary`, provider errors, due fixtures and counts.
5. For a real settlement, trace one concrete match through verified `match_results`, predictions, `coupon_legs`, coupon finance and exactly one correct bankroll payout/refund (or correct loss). Never claim E2E from health alone.

## Handoff rule

Do not repeat PR #171 or #172. Continue this Cron wiring/observability branch and keep API-Football, FootyNomad and ESPN responsibilities separate.


## PR #173 merged and deployed — 2026-12-17

- PR #173: https://github.com/damianwalus3-jpg/moneyball-global/pull/173 — MERGED.
- Merge commit: `f67427e1a6ae239ebcb4a274f94870586c083d47`.
- PR CI run `50103685411`: SUCCESS.
- Post-merge main CI run `50103936541`: SUCCESS. Unit tests (including the new scheduled-handler lifecycle test), TypeScript, build, generated Cron bundle validation and Wrangler dry-run all passed.
- Cloudflare deploy run `50103936553`: SUCCESS for the exact merge commit.
- Deployed Worker version: `f65a7bbc-88d8-42a1-840d-8ac23a004b65`.
- Generated deployment evidence:
  - `PASS generated Cron Trigger: */30 * * * *`
  - `PASS Worker main entry contains scheduled handler: index.mjs`
  - result-sync code plus D1 run table and FootyNomad/ESPN markers present in the generated bundle.
- Production health read during deploy at **17:41:51 Europe/Brussels**:
  - `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`.
  - `api_football_key_configured=true`, `api_football_transport="direct"`.
  - result providers FootyNomad + ESPN and dual-source agreement required.
  - all four D1 databases ready, 8/8 migrations, no missing tables.
  - `automatic_results_sync=null`.
- This health read occurred before the next Cron boundary at 18:00 Europe/Brussels. It does not show a failure of the scheduled invocation; it only confirms no run-start record had been written as of 17:41:51.
- The worker's static health field `mode="parallel-shards-readiness-only"` remains a D1 architecture label, not a Cron execution signal.
- A one-time production runtime check is scheduled for **18:05 Europe/Brussels**. It will read the health endpoint, re-read once if status is `running`, and append the real observed state here without manually triggering settlement.
- No real match or coupon settlement is claimed yet. Require a non-null scheduler run and, for E2E, inspect one concrete match, predictions, coupon legs, coupon status and exactly one correct bankroll transaction.

**Next gate:** read `automatic_results_sync` after the 18:00 cron boundary. If still null, inspect Cloudflare Cron Past Events/logs; if running, allow the scheduled execution to finish; if completed, inspect source counts and provider errors before any settlement claim.


## Production verification — 2026-12-17 18:02 Europe/Brussels

### Exact production health read

Read-only GET: `https://moneyball-global.damianwalus3.workers.dev/api/d1/health`

Observed at **2026-12-17 18:02:03 Europe/Brussels** (GitHub deploy job's final health verification at 17:01:59 UTC and an independent fresh endpoint read immediately after deploy completion):

- `ok=true`
- `api_football_key_configured=true`
- `api_football_transport="direct"` — unchanged.
- `result_providers=["FootyNomad","ESPN"]`
- `result_provider_policy="dual-source-agreement-required"`
- All four D1 databases ready: main, predictions_a, predictions_b, odds; each 8/8 migrations and no missing tables.
- `automatic_results_sync=null`.
- `mode="parallel-shards-readiness-only"` (static architecture label, not evidence of Cron execution).
- `production_cutover=false`, `user_data_migrated=false`.

Because `automatic_results_sync` is null, the health endpoint supplied no `scheduled_at`, `completed_at`, `status`, `summary.reason`, `due_matches`, `result_sources`, `public_feed_dates_requested`, `dual_source_confirmations`, `verified_results_saved`, `void_fixtures`, `predictions_settled`, `coupons_settled`, or `provider_errors` for a production run. These values are **not inferred**.

### Important distinction: CI test output is not production Cron evidence

The latest deployment job log contains a line with `[moneyball-d1-results-sync] run`, `NO_DUE_API_FOOTBALL_MATCHES`, and `due_matches:0`. Inspection of the surrounding log lines proves that this output belongs to the unit test `src/server.scheduled.test.ts > Cloudflare scheduled D1 result sync > persists a running record before starting result synchronization and completes it`. It is **test simulation**, not a Cloudflare production scheduled invocation. It must not be reported as a successful production Cron run and must not be used to claim there were zero due production matches.

### Latest merge and deployment

- PR #174, settlement batch fail-closed guard: merged.
- Merge commit: `1cf16978d2093a7ee0a012d5f405448fd7b067bb`.
- CI run `50107954809`: SUCCESS.
- Post-merge CI run `50108210004`: completed successfully as part of the production pipeline.
- Latest deploy run `50108210029`: SUCCESS.
- Latest Worker Version ID read directly from that deploy job log: `1d1d73ee-587d-40f0-bbc4-47a235371a2c`.
- This supersedes both the supplied documentary version `824eafa9-faaa-4f6d-8e54-c51e28191d63` and the earlier checkpoint value `f65a7bbc-88d8-42a1-840d-8ac23a004b65`.
- Generated bundle validation passed: `PASS generated Cron Trigger: */30 * * * *`.
- Deployment health verification passed all four D1 readiness checks, 8/8 migrations each, no missing tables.
- No manual synchronizer invocation was made. No production match results, predictions, coupon legs, coupons, or bankroll transactions were modified by this verification.

### Conclusion and unresolved production proof

**Production automatic result sync remains UNCONFIRMED.** The fresh health endpoint still returns `automatic_results_sync=null` after the latest deployment. The GitHub CI scheduled-handler test proves the handler's lifecycle logic in a test harness only; it does not prove that Cloudflare delivered the 18:00 scheduled event in production.

The latest deployment workflow log does not expose Cloudflare Cron Past Events or production scheduled invocation logs. Those must be checked in Cloudflare Workers > moneyball-global > Settings > Trigger Events > View events, or in Workers Logs filtered to the `scheduled` event. Cloudflare documents Cron Events and Workers Logs as the authoritative execution-history surfaces: https://developers.cloudflare.com/workers/configuration/cron-triggers/ and https://developers.cloudflare.com/workers/observability/logs/workers-logs/.

No production settlement is claimed. E2E proof still requires one concrete `match_id` and `coupon_id`, verified result/prediction/leg/coupon state, and exactly one correct bankroll payout/refund transaction (or the correct loss path).


## PR #175 production check — 2026-12-17 18:30 Europe/Brussels

- PR #175 merged at 17:24:47 UTC; merge commit: `9d7a642a2d4f022682ce1aad5592de51422234c6`. The PR description identifies the production Worker version expected after deploy as `327bb654-fcc3-43fc-a9f1-fee127693eee` (this version ID was supplied as the verification target, not independently confirmed in this run).
- Direct cache-busted GET at 18:30:32 Europe/Brussels: `/api/d1/health?cache_bust=20261217183032` returned HTTP-readable JSON with `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; all four D1 databases ready, each 8/8 migrations and no missing tables.
- API-Football remains configured with `api_football_transport="direct"`. Result providers remain FootyNomad + ESPN with `dual-source-agreement-required`.
- Crucial observation: `automatic_results_sync=null`. Thus this health response contains no run ID or `scheduled_at`, `completed_at`, `status`, summary, due-match/provider counters, confirmations, saved results, settlements, or provider errors. These fields are unavailable, not zero.
- The 18:30 local boundary corresponds to 17:30 UTC. This endpoint read alone does not prove whether Cloudflare invoked the scheduled handler.
- Cloudflare GraphQL `workersInvocationsScheduled` and Workers Logs could not be queried in this execution because no Cloudflare account credentials/GraphQL connector were available. Therefore invocation status, exact `datetime` / `scheduledDatetime`, environment, cron, and Worker version are **not independently verified** here. No claim is made that version `327bb654-fcc3-43fc-a9f1-fee127693eee` handled an invocation.
- No production log evidence was obtained for the Nitro hook registration/start markers or the two named startup errors. Do not infer either their presence or absence.
- No production run row or concrete match IDs were available; no match_results, predictions, coupon legs/status, or bankroll transactions were inspected. No real settlement/E2E claim.
- No manual production data changes were made.
- Invariants preserved: API-Football tasks/key/transport unchanged; FootyNomad + ESPN dual-source requirement unchanged; probability strictly >65%, EV >= +3%, fixed €5 virtual stake and existing coupon rules unchanged.

### Required next diagnostic

Obtain read-only Cloudflare GraphQL Analytics credentials and query `workersInvocationsScheduled` for `moneyball-global`, `*/30 * * * *`, production, last 90 minutes; then query Workers Logs for the exact version and scheduled event. If a scheduled invocation exists but health remains null, inspect its logs for Nitro hook registration/start and D1 start-record errors. Do not manually trigger settlement. Only trace settlement if persisted verified result records expose concrete IDs.
