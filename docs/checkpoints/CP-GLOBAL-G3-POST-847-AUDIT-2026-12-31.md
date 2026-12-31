# Checkpoint: MONEYBALL GLOBAL — post-PR #847 G3/G4/G6 audit — 2026-12-31

## Current decision

**Stage 3 engineering progress remains 69.17% (69% rounded). Stage 3 business acceptance remains BLOCKED.**

This checkpoint records the latest production audits and a test-runtime fix merged after PR #846. It does not mark G3, G4/G6 or the full stage complete. GLOBAL automatic coupon generation remains disabled until independent G3, G4 and G6 acceptance gates pass.

## Main revision and CI

- Main commit: `506446da151d72fd265603a2c899210284c58429`.
- PR #847 merged: https://github.com/damianwalus3-jpg/moneyball-global/pull/847.
- CI #4743 / run `52973218907`: **SUCCESS**.
- Test result: **1,752 tests passed across 149 test files**.
- TypeScript: PASS; production build: PASS; generated Cloudflare Cron validation: PASS; Wrangler Worker dry-run: PASS.
- The PR changed only `server/utils/d1-global-owner-history-benchmark.test.ts`. It replaced two full G3 report evaluations in one recency/venue leakage test with direct calls to the dedicated recency shadow function. The same 200-row chronological sample, 15-candidate assertion and future-outcome mutation check remain.
- This resolves the 5-second timeout observed in main CI #4742 without changing model selection, live predictions, odds, EV, coupon rules or settlement logic.
- The merged change is test-only; the latest production runtime deploy remains Cloudflare deploy #2093 from the preceding runtime release. No new runtime behavior is introduced by PR #847.

## Latest official post-deploy production audits

### G3 — workflow successful, business gate BLOCKED

- Owner G3 read-only audit #102, run `52972050313`, generated `2026-12-31T13:21:12.941Z`.
- Audit status COMPLETE; business gate: `BLOCKED_MODEL_OR_SAMPLE`.
- Owner-verified fixtures: 1,803; source rows fetched: 3,252; no source truncation.
- Shared archive history: 1,225 rows, read status COMPLETE.
- Chronological target splits: development 1,081; validation 361; untouched holdout 361.
- Forecasts evaluated: development 364; validation 304; untouched holdout 317.
- Market comparison sample: 169; validation 52; untouched holdout 117; 995 complete bookmaker triplets.
- Crucial remaining gap: **zero development targets have historical market quotes**. Validation and holdout quote coverage cannot be used to tune parameters.

Same-fixture model-versus-market metrics:

| Split / metric | Model | Market | Model minus market | Allowed |
|---|---:|---:|---:|---:|
| Validation Brier | 0.597337 | 0.583911 | +0.013426 | +0.010000 |
| Validation log-loss | 1.004424 | 0.986851 | +0.017573 | +0.020000 |
| Validation ECE | 0.098769 | 0.139142 | -0.040372 | +0.030000 |
| Untouched holdout Brier | 0.626744 | 0.589412 | +0.037333 | +0.010000 |
| Untouched holdout log-loss | 1.040591 | 0.984795 | +0.055796 | +0.020000 |
| Untouched holdout ECE | 0.075755 | 0.052451 | +0.023304 | +0.030000 |

The development-only DC, Elo, temperature and recency challengers remain diagnostic. None is promoted to the live model: the DC challenger does not close the market gap, and the Elo challenger remains worse than market on the same-sample validation/holdout metrics. Keep validation and untouched holdout evaluation-only.

### G4 — PASS (point-in-time availability only)

- Audit #379, run `52972050192`, generated `2026-12-31T13:21:05.325Z`.
- Raw joined rows: 25,092; GLOBAL rows in query: 6,453.
- Nine scheduled GLOBAL fixtures in the seven-day horizon; zero scheduled today at audit time.
- Fresh valid quote rows: 5,134 across 9 fixtures; 67 bookmakers.
- Complete 1X2: all 9 fixtures; 325 complete fixture/provider/bookmaker triplets.
- 48 stale rows rejected by the six-hour capture/poll/price freshness policy.
- G4 PASS is an availability check, not a profitability claim. Each candidate still requires an exact fresh price for its market and selection and EV >= +3%.

### G6 — BLOCKED

- Audit #311, run `52972050122`, generated `2026-12-31T13:21:02.858Z`.
- Gate: `G6_BLOCKED`.
- Reasons: `NO_GLOBAL_COUPON`, `NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT`, `NO_GLOBAL_SETTLEMENT_IN_LAST_24H`.
- Official GLOBAL coupons: 0; verified dual-source results: 0; official settlements in last 24h: 0.
- Zero finance mismatches with zero settlement records is not a PASS. Do not invent coupon, result, settlement or wallet entries.

## OddsPapi history import — quota and execution contract

- Last G3 report records importer status `not_started`, phase `not_started`, zero targets, zero historical fixtures queried, zero historical odds requests and zero quote rows saved.
- Scheduler state remains `deferred` because the provider's monthly discovery/request quota was exhausted. Recorded resume: `2027-01-01T00:00:00Z` (01:00 Europe/Brussels).
- The first eligible five-minute scheduler slot after reset is the next scheduled slot at UTC minute 02 (01:02 Brussels), provided the Worker secret, provider plan/account access and single-owner guard all validate.
- The official OddsPapi endpoint documentation says `/v4/historical-odds` history calls do not use the monthly request quota; each call supports up to three bookmakers, requires at least three seconds between calls per key, and the free plan only serves settled fixtures. Historical records are available since January 2026:
  - https://oddspapi.io/en/docs/get-historical-odds
  - https://oddspapi.io/en/pricing
- The quota-metered discovery calls remain bounded by the current importer plan (42 date windows plus market catalogue, within its protected request reserve). Do not bypass the quota, make synthetic quote rows, or loosen fixture matching.
- After reset, verify that the scheduler leaves `deferred`, initializes its owner-scoped resumable plan, performs bounded discovery, matches exact country/competition/home-away ordering/kickoff identity, and imports only real pre-kickoff price timestamps. Resume the cursor after each bookmaker group. Re-run the official G3 audit after enough development evidence is saved.
- OddsRelay remains limited to late 2026 (525 targets, 209 mapped, 316 unmapped; 5,412 quote rows / 902 importer triplets) and does not fill the development period. TipsAudit yielded zero exact fixture candidates and is not authorized to import prices.

## Stage 3 progress accounting

The six workstreams remain:

| Workstream | Progress |
|---|---:|
| Archive history, D1 indexes and read optimization | 100% |
| OddsPapi discovery/importer/scheduler readiness | 80% |
| G3 audit, diagnostics and reporting | 100% |
| Model market-fit / tuning | 35% |
| G4 fresh prematch odds readiness | 100% |
| G6 coupon / settlement evidence | 0% |

Average: `(100 + 80 + 100 + 35 + 100 + 0) / 6 = 69.1667%`, reported as **69.17% exact / 69% rounded**. PR #847 is CI/test-quality hardening and does not justify increasing the Stage 3 percentage.

## Non-negotiable safeguards

- Keep GLOBAL coupon generation disabled until G3, G4 and G6 independently PASS.
- Keep chronological development / validation / untouched-holdout isolation.
- Do not tune against validation or holdout; do not lower Brier/log-loss/ECE tolerances.
- Keep exact fixture identity, true source timestamps, freshness checks and EV >= +3%.
- Do not create synthetic historical odds, predictions, coupons, results, settlements, or ledger entries.
- Do not alter stakes, bankroll or settlement policies to manufacture acceptance.
