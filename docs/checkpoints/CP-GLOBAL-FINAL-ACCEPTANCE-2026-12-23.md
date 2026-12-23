# MONEYBALL GLOBAL — final acceptance checkpoint

Date: 2026-12-23 (Europe/Brussels)

## Current production baseline

- Repository: `damianwalus3-jpg/moneyball-global`
- Production branch: `main`
- Main SHA audited: `8fb02b8f8760c229f2032739ac83498b72dcdbac` (PR #525).
- Cloudflare Worker version from deploy run `51411475077`: `67edb39d-9956-4c6d-9380-463254d1adab`.
- Exact-main CI run `51411475037`: SUCCESS; 97/97 test files passed; TypeScript, app build, Cron handler verification and Wrangler binding dry-run passed.
- Exact-main Cloudflare deploy run `51411475077`: SUCCESS; Worker deployed; read-only production SQL smoke tests passed.
- Production D1 health read: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; main, predictions_a, predictions_b and odds each ready at 18/18 migrations, no missing tables.
- `production_cutover=false` remains. This checkpoint does not declare the old Supabase/D1 cutover complete.

## GLOBAL functionality already merged to main

- PR #511: independent GLOBAL live odds, coupon generation path and result-settlement queues; EUROPA/GLOBAL markers, separate idempotency and duplicate keys, exact scan quote validation, separate reconciliation queues. Shared fixture results may be fetched once, while prediction/coupon settlement remains scope-specific.
- PR #512: scope-aware result handling and GLOBAL odds cursor/quota UI correction.
- PR #514: exact model market/selection quote diagnostics, raw-EV diagnostics, optional history preflight behavior and corrected API-Football quota metadata interpretation.
- PR #518: Betano classified as a Belgian alternative bookmaker.
- PR #521: GLOBAL forecast cards can show a valid exact-market/selection scan quote and raw EV; missing, stale or mismatched quotes are not substituted from historical prediction odds.
- PR #524: GLOBAL archive history uses a maximum of 17 recent matches per team (EUROPA remains 80); archived paired xG values are joined into the model history when available; GLOBAL exact quote snapshots are locked across subsequent scans.
- PR #525: production health/deploy verification updated to migration 18/18.

The above items are already in the current production `main`. Do not reapply the stale feature branch or cherry-pick its duplicate changes.

## Old PR #526 — closed as superseded

- PR #526: https://github.com/damianwalus3-jpg/moneyball-global/pull/526
- Closed without merge because its branch diverged from current main (14 commits behind) while PR #511/#514/#521/#524/#525 had already delivered the intended features with newer production code.
- The PR branch's full Moneyball CI once failed because one new test still expected `GLOBAL_COUPON_GENERATION_ENABLED=true` after the gate had correctly been restored to false. 1,168 tests passed and one stale assertion failed. This was not a reason to open the production gate.
- No changes from PR #526 were merged into production. Preserve current main as source of truth.

## Current production data / history

Live health at checkpoint time:
- OpenFootball v4 archive: 140 catalog rows, 134 complete, 0 running, 6 failed; 27,912 fixtures and results imported.
- Archive data is research/model input only. It is not owner-verified API-Football history and must never be treated as verified settlement data.
- GLOBAL's 17-match-per-team cap applies to recent archive history. xG is used only for archived fixtures with an available, complete paired home/away xG record; missing xG remains null. There is no verified evidence here that all teams or all 17 history rows have xG coverage.
- The current health endpoint does not expose a reliable aggregate xG coverage count. A read-only xG coverage diagnostic is still required before claiming that xG is available for every GLOBAL match.

## G4 — production odds audit PASS (point-in-time)

Read-only audit workflow:
- Run `51394718969`; artifact `17688223181`.
- Audit date/time: 2026-12-23 18:29 Brussels.
- Production ODDS D1 `provider_odds JOIN matches`, SELECT-only.
- Eligible same-day scheduled GLOBAL fixtures: 17.
- Fresh valid quote rows: 1,435; fresh fixtures: 17/17.
- Named bookmakers: 10 — 1xBet, Bet365, BetVictor, Betano, Betfair, Dafabet, Marathonbet, Pinnacle, SBO, William Hill.
- Provider fixture IDs matched: 17.
- Complete same-fixture/provider/bookmaker 1X2 triplets: 133; all 17 fixtures had at least one complete triplet.
- Invalid/missing/stale/future timestamp, provider, bookmaker, market, phase and suspension rejection counters: zero.
- G4 audit gate: PASS.

Limit: this is an operational snapshot for the audited time. It does not certify every model pick has an exact fresh price for its specific market/selection and EV >= +3%; scan-level candidate diagnostics still need to be evaluated on the newest authenticated scan.

## G3 — NOT PASSED

### Public archive research benchmark
Run `51394718978`, artifact `17687059511`:
- 14,563 public OpenFootball targets evaluated chronologically (60/20/20).
- Validation and untouched holdout Brier/log loss were better than the transparent baseline.
- Untouched holdout model ECE: 0.038730; baseline ECE: 0.007023; gap: 0.03171, exceeding the allowed +0.03 by 0.00171.
- Historical prematch market comparison sample: 0.
- Gate: `BLOCKED_MODEL_OR_SAMPLE`.
- OpenFootball results are public research observations only, not owner-verified API-Football history and not settlement-eligible.

### Source-labelled API-Football history benchmark
Run `51397828545`, artifact `17690576844`:
- 549 source-labelled GLOBAL fixtures.
- Development forecasts evaluated: 28; validation: 22; untouched holdout: 42.
- Validation needs at least 30 evaluations; it is short by 8.
- The extraction did not bind the SQL to the authenticated user's `owner_id`; therefore the 549 count cannot be certified as this owner's verified history sample.
- Market-comparison sample: 0.
- Gate: blocked. Do not promote this benchmark to owner-verified G3.

Required G3 work:
1. Use owner-scoped extraction, bound to the authenticated owner's identity in a protected path. Never expose other users' raw history or identifiers in a shared artifact.
2. Collect at least 60 genuinely owner-verified GLOBAL history fixtures and at least 30 evaluated forecasts in both chronological validation and untouched holdout.
3. Preserve past-only chronology, same-country/competition filters and the existing minimum team-history/coverage requirements.
4. Evaluate model calibration on development/validation only; do not tune against the untouched holdout and do not relax acceptance thresholds.

## G6 — NOT PASSED; production result sync currently blocked

The independent EUROPA/GLOBAL result queues and coupon reconciliation paths are merged, but authenticated end-to-end GLOBAL acceptance has not been demonstrated.

Latest live health shows:
- Automatic result sync `blocked` at 2026-12-23T19:00:46Z.
- Summary error: `D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window.`
- That run saved zero verified results and settled zero predictions/coupons.
- Runs at 18:00Z and 18:30Z were also blocked; earlier runs were partial. A Highlightly run saved one verified result but settled no predictions or coupons.
- This is a D1 resource-window failure, not proof of any provider result. The exact triggering query is not identified by the health payload; do not assert an unproven single-query root cause.

Required G6 work:
1. Diagnose current D1 result-sync resource usage with query-level timings/metrics or narrow isolated tests; use existing bounded batch/index protections and avoid blind retries.
2. Prove an authenticated GLOBAL prediction and coupon leg settle only after required dual-source agreement.
3. Verify idempotent wallet accounting and correct pending/won/lost/void behavior.
4. Prove EUROPA and GLOBAL remain isolated, including a shared fixture case.
5. Perform acceptance in a protected staging/test path where possible; do not create fake production coupons to force a pass.

## Coupon activation gate — KEEP CLOSED

Current source constant on main:
`GLOBAL_COUPON_GENERATION_ENABLED=false`.

The GLOBAL coupon endpoint independently rejects GLOBAL writes with `GLOBAL_MODEL_VALIDATION_GATE_CLOSED` while required gates are not accepted. This is correct.

Do not:
- set the flag true before G3, G4 and G6 independently pass;
- lower probability, EV, quote freshness, bookmaker, market or history criteria;
- use public archive rows as owner-verified results;
- settle a coupon from a single unconfirmed source;
- mix EUROPA and GLOBAL predictions or coupon legs.

The generator implementation is present, but production coupon writing is not yet approved. This checkpoint must not describe GLOBAL coupon generation as live/working in production until the gate is legitimately opened and authenticated E2E is verified.

## Exact continuation plan

1. On Android, run one fresh production GLOBAL scan only when the app reports valid API-Football access/quota; keep the local key in the browser, never paste it into chat. Capture the completed scan report showing pagination, exact market/selection quote coverage, raw EV split, history calls/cache/pending and errors.
2. Build an owner-scoped G3 sample with at least 60 genuine owner history fixtures and adequate validation/holdout counts; run the source-aware chronological benchmark.
3. Diagnose the live D1 overload in automatic results sync, then complete G6 with real dual-source settlement and isolated wallet reconciliation.
4. Add a read-only xG coverage report by country/competition/team and recent-17 fixture count; report complete, partial and missing xG without inventing values.
5. Rerun G4 after materially new quotes or scans; preserve exact timestamps and source mappings.
6. Only after G3, G4 and G6 all pass, revisit the GLOBAL coupon write flag and perform a controlled authenticated acceptance test.

## Verified links
- Production health: https://moneyball-global.damianwalus3.workers.dev/api/d1/health
- G4 run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51394718969
- Public G3 run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51394718978
- Source-labelled history G3 run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51397828545
- PR #511: https://github.com/damianwalus3-jpg/moneyball-global/pull/511
- PR #514: https://github.com/damianwalus3-jpg/moneyball-global/pull/514
- PR #521: https://github.com/damianwalus3-jpg/moneyball-global/pull/521
- PR #524: https://github.com/damianwalus3-jpg/moneyball-global/pull/524
- PR #525: https://github.com/damianwalus3-jpg/moneyball-global/pull/525
- Superseded PR #526 (closed): https://github.com/damianwalus3-jpg/moneyball-global/pull/526
