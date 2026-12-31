# MONEYBALL GLOBAL — G3 post-PR #843 production audit — 2026-12-31

## Current decision

**Stage 3 engineering progress remains 68.33% (68% rounded). Stage 3 acceptance is still BLOCKED.** The new Dixon–Coles/temperature shadow is implemented, tested and evaluated, but it does not close the G3 market-comparison gap. G4 passes. G6 remains blocked because no official GLOBAL coupon/results/settlements exist.

No live model, coupon writer, probability threshold, EV requirement, bookmaker policy, odds freshness rule, stake, bankroll or settlement guard was changed.

## PR #843 — merged and deployed

- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/843
- Merge commit: `e2fed0bad0da8f3a224167bc32ba770fd4fefbe9`.
- Branch CI run #4734 / Actions run `52969044423`: SUCCESS.
- Post-merge main CI run #4735 / Actions run `52969364420`: SUCCESS.
- Cloudflare production deploy run #2090 / Actions run `52969364361`: SUCCESS.
- Cloudflare PR preview was deployed successfully.
- Vercel returned its independent free daily deployment-rate limit; Vercel is not the production hosting target.
- The PR only adds a read-only G3 shadow/report field and tests. It preserves exact country + competition history scope and the availability-aware latest-17 selection contract fixed in PR #841.

## Post-deploy owner G3 audit

- Workflow run #99 / Actions run `52969639265`, generated `2026-12-31T13:04:18.437Z`.
- Workflow execution: SUCCESS; read-only audit status: COMPLETE.
- Audited main commit: `e2fed0bad0da8f3a224167bc32ba770fd4fefbe9`.
- Source rows fetched: 3,252; source truncation: false.
- Shared archive history: 1,225 rows, read status COMPLETE, no read error.
- Owner-verified forecast targets: 1,803; chronological split: development 1,081, validation 361, untouched holdout 361.
- Forecasts evaluated: development 364, validation 304, holdout 317.
- G3 business gate: `BLOCKED_MODEL_OR_SAMPLE`.

### Primary production model versus historical baseline

| Split | Model Brier | Baseline Brier | Model log-loss | Baseline log-loss |
|---|---:|---:|---:|---:|
| Validation | 0.621687 | 0.666126 | 1.039328 | 1.097439 |
| Untouched holdout | 0.625127 | 0.646999 | 1.038167 | 1.070883 |

The primary model still beats the historical baseline on Brier and log-loss. This does not substitute for the required market comparison.

### Same-fixture model versus market comparison

- Development targets with verified historical market quotes: **0**.
- Validation market sample: 52; untouched holdout market sample: 117.
- Complete bookmaker 1X2 triplets reported by the G3 benchmark: 995.

| Split | Model Brier | Market Brier | Model log-loss | Market log-loss |
|---|---:|---:|---:|---:|
| Validation (same 52 fixtures) | 0.597337 | 0.583911 | 1.004424 | 0.986851 |
| Untouched holdout (same 117 fixtures) | 0.626744 | 0.589412 | 1.040591 | 0.984795 |

Allowed model-minus-market tolerances remain Brier +0.01, log-loss +0.02 and top-label ECE +0.03. Validation Brier exceeds tolerance by 0.003426. Holdout Brier exceeds tolerance by 0.027333 and holdout log-loss by 0.035796. ECE remains within tolerance. The gate therefore stays BLOCKED.

### New Dixon–Coles + 1X2 temperature shadow

- Status: COMPLETE; 25 predeclared candidates evaluated.
- Selection: development only, minimum development Brier then log-loss. Validation, untouched holdout and market quotes were not used for parameter selection.
- Selected options: recency half-life 180 days, venue shrinkage 8, Dixon–Coles rho +0.05, 1X2 probability temperature 1.35.
- Development: sample 364, Brier 0.637011, log-loss 1.057709.
- Validation: sample 304, Brier 0.623254, log-loss 1.039412, ECE 0.049093.
- Untouched holdout: sample 317, Brier 0.631190, log-loss 1.048631, ECE 0.043684.
- The shadow is slightly worse than the primary model on the full validation and holdout samples; it is not promoted or applied to live scanning.
- The shadow itself does not change the authoritative G3 gate or coupon eligibility.

## G4 — PASS

Post-deploy audit run #376 / Actions run `52969639343`, generated `2026-12-31T13:04:38Z`:
- 5,134 fresh valid quote rows in the seven-day Europe/Brussels window.
- 9 fixtures with fresh valid odds; each had a complete 1X2 triplet.
- 325 complete fixture-provider-bookmaker 1X2 triplets; 67 named bookmakers observed.
- 48 stale quote rows were rejected.
- G4 is an operational availability check, not a profitability claim. Each actual candidate still needs a fresh exact-market/selection quote and EV >= +3%.

## G6 — BLOCKED

Post-deploy audit run #308 / Actions run `52969639485`, generated `2026-12-31T13:04:19Z`:
- Official GLOBAL coupons: 0.
- Verified dual-source GLOBAL results linked to coupons: 0.
- Official GLOBAL settlements in the last 24 hours: 0.
- Gate: `G6_BLOCKED`, reasons `NO_GLOBAL_COUPON`, `NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT`, `NO_GLOBAL_SETTLEMENT_IN_LAST_24H`.
- Zero financial mismatches with zero settlements is not a PASS. Do not synthesize coupons, results, settlements or wallet entries.

## Historical odds import dependency

### OddsPapi

- Import status/phase: `not_started`; scheduler status: `deferred`.
- Reason: `ODDSPAPI_REQUEST_QUOTA_EXHAUSTED_WAITING_FOR_RESET`.
- Historical fixtures queried: 0; historical odds requests: 0; quotes saved: 0.
- Recorded resume time: `2027-01-01T00:00:00Z` (01:00 Europe/Brussels).
- The five-minute importer is deployed; the first eligible slot after reset should initialize discovery. Confirm it in a fresh report; do not assume the importer started merely because the scheduled time passed.
- The 42-window discovery pass and the 18-fixture historical batch limit remain unchanged. Preserve exact provider fixture ID, ordered teams, competition, settled result and pre-kickoff quote timestamp checks.

### OddsRelay and TipsAudit

- OddsRelay: complete archive window 2026-11-16 through 2026-12-28; 525 target fixtures, 209 mapped, 316 unmapped; 5,412 quote rows saved, 902 complete triplets; 44,600 tokens remaining.
- This archive does not fill the development market sample. Do not treat the November/December dataset as development training evidence or remap approximate fixture names.
- TipsAudit public snapshot audit: 9,663 source rows, 9,594 valid rows, zero exact fixture candidates accepted; no odds imported.

## Stage 3 progress calculation

The same six equally weighted workstreams remain:

| Workstream | Progress | Evidence |
|---|---:|---|
| Archive history, D1 indexes and read optimization | 100% | Shared archive read COMPLETE; PRs #826/#832/#840/#841 |
| OddsPapi discovery/importer/scheduler readiness | 80% | Importer and 42-window discovery deployed; actual backfill awaits quota reset |
| G3 audit, diagnostic and reporting | 100% | Post-#843 G3 artifact generated; shadow included in report |
| Model market-fit/tuning | 30% | DC challenger evaluated but not promoted; zero development market quotes and market gate still fails |
| G4 fresh prematch odds | 100% | Post-deploy G4 PASS |
| G6 actual coupon/settlement evidence | 0% | No official GLOBAL coupon lifecycle or dual-source settlement evidence |

Arithmetic: (100 + 80 + 100 + 30 + 100 + 0) / 6 = **68.33%**, rounded to **68%**. This is an engineering-progress estimate, not Stage 3 acceptance.

## Next acceptance steps

1. After 2027-01-01 01:00 Europe/Brussels, confirm the first OddsPapi importer slot initializes discovery and persists its plan/cursor.
2. Verify exact provider fixture mapping and complete timestamped pre-kickoff 1X2 triplets. Require at least 30 unique development fixtures with market data before selecting a market-aware weight.
3. Tune only on development. Keep validation and untouched holdout completely out of parameter selection, then re-run owner G3.
4. Require the unchanged Brier/log-loss/ECE tolerances against both historical baseline and market on validation and untouched holdout.
5. Keep G4's per-candidate six-hour exact-quote and EV >= +3% requirements.
6. Only after G3 PASS and G4 PASS, allow a genuine controlled official GLOBAL coupon lifecycle so G6 can be tested using two independent result sources and exactly-once settlement.

## Release decision

- Do not enable the GLOBAL automatic coupon generator while G3 is blocked.
- Do not promote the Dixon–Coles/temperature shadow or the 180/8 recency shadow.
- Do not relax quote, probability, EV, stake, bookmaker, or settlement rules.
- Stage 3 remains **68.33% engineering progress / acceptance BLOCKED**.
