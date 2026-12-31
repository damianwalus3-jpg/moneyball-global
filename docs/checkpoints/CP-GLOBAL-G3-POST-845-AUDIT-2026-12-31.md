# MONEYBALL GLOBAL — official G3/G4/G6 audit after PR #845 — 2026-12-31

## Executive status

**Stage 3 engineering progress: 69.17% (69% rounded). Stage 3 business acceptance: BLOCKED.**

This checkpoint separates engineering completion from business acceptance. The efficient chronological Elo diagnostic has been implemented, tested, deployed and evaluated on the production owner-history sample. It did not bring the model within the existing market-comparison limits. The Elo shadow remains diagnostic-only; the live Poisson model, automatic coupon generator and all policy gates are unchanged.

## PR #845 — efficient chronological Elo shadow

- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/845
- Merge commit: `bccb87446619a62ccd82a5b499e45462a9d7e023`.
- PR CI #4739 / run `52970867169`: SUCCESS.
- Main CI #4740 / run `52971106254`: SUCCESS.
- Cloudflare production deploy #2092 / run `52971106210`: SUCCESS.
- Full main CI: tests, Supabase Edge type-check, app TypeScript, production build, Cron handler validation and Wrangler binding dry run all passed.
- The shadow groups history by exact country + competition, respects the three-hour result-availability delay and minimum four appearances per team, computes Elo snapshots once and reuses them across four predeclared blend weights. The blend weight is selected on development only; validation and untouched holdout are used only after selection.
- Missing scores are rejected; they are not treated as 0–0.
- No production scanner, probability, coupon, odds, EV, stake, bankroll or settlement behavior was changed.

## Official post-deploy owner G3 audit #101

- Workflow run #101 / Actions run `52971371814`, generated `2026-12-31T13:17:09Z`.
- Workflow execution: SUCCESS; read-only audit: COMPLETE.
- Audited main commit: `bccb87446619a62ccd82a5b499e45462a9d7e023`.
- Business gate: `BLOCKED_MODEL_OR_SAMPLE`.
- Owner-verified fixtures: 1,803; source rows were not truncated.
- Shared archive history: 1,225 rows read; 197 duplicate archive rows ignored.
- Chronological targets: development 1,081; validation 361; untouched holdout 361.
- Forecasts evaluated: development 364; validation 304; untouched holdout 317.
- Exact-scope and past-only history remain enforced; latest team form cap 17, diagnostic minimum four prior matches.

### Primary model versus historical baseline

| Split | Model Brier | Baseline Brier | Model log-loss | Baseline log-loss |
|---|---:|---:|---:|---:|
| Validation | 0.621687 | 0.666126 | 1.039328 | 1.097439 |
| Untouched holdout | 0.625127 | 0.646999 | 1.038167 | 1.070883 |

The primary model still beats the historical baseline. The independent market comparison is a separate required condition.

### Same-fixture model versus market

- Market-covered validation fixtures: 52.
- Market-covered untouched holdout fixtures: 117.
- Complete bookmaker 1X2 triplets: 995.
- Development targets with historical market quotes: **0**.

| Split | Primary model Brier | Market Brier | Primary model log-loss | Market log-loss |
|---|---:|---:|---:|---:|
| Validation (52 fixtures) | 0.597337 | 0.583911 | 1.004424 | 0.986851 |
| Untouched holdout (117 fixtures) | 0.626744 | 0.589412 | 1.040591 | 0.984795 |

The unchanged limits are model-minus-market Brier <= +0.01, log-loss <= +0.02 and top-label ECE <= +0.03. Validation Brier is +0.013426 above market, exceeding its allowance by 0.003426. Holdout Brier is +0.037333 above market and log-loss +0.055796, exceeding both allowances. Development still has no historical market-quote coverage, so market blending cannot be honestly tuned on development.

### Chronological Elo blend shadow — evaluated, not promoted

- Status: `COMPLETE`; four predeclared weights evaluated.
- Selected weight: **0.30**, chosen only on development by log-loss then Brier.
- Development Elo coverage: 360/364.
- Validation Elo coverage: 301/304.
- Untouched holdout Elo coverage: 317/317.

| Split | Elo blend Brier | Elo blend log-loss | Sample |
|---|---:|---:|---:|
| Development | 0.640813 | 1.063273 | 364 |
| Validation | 0.622875 | 1.040747 | 304 |
| Untouched holdout | 0.624234 | 1.037402 | 317 |

On the exact market-paired fixtures:
- Validation, n=52: Elo Brier 0.596300 / log-loss 1.000707; market Brier 0.583911 / log-loss 0.986851.
- Untouched holdout, n=117: Elo Brier 0.622662 / log-loss 1.036398; market Brier 0.589412 / log-loss 0.984795.
- Elo slightly improves the primary full-sample holdout metrics, but worsens validation and still materially misses the market on the untouched holdout. The report explicitly records `selected_candidate_meets_unchanged_model_and_market_rules=false`.
- The challenger is not promoted, does not alter live scanning and cannot authorize coupon generation.

### Dixon–Coles / temperature shadow

- 25 candidates completed; selection used development only.
- Selected `rho=+0.05`, `1X2 temperature=1.35`, with recency half-life 180 days and venue shrinkage 8.
- The previous official post-#843 benchmark found the shadow worse than the primary model on the full validation and holdout samples. It remains diagnostic-only and has not been promoted.

## Official G4 — PASS

- Workflow run #378 / Actions run `52971371835`, generated `2026-12-31T13:16:21Z`.
- Business gate: `PASS`.
- Audit horizon: 2026-12-31 through 2027-01-06 in Europe/Brussels.
- Raw joined quote rows: 25,092; GLOBAL fixtures in query: 12; nine scheduled fixtures in the seven-day window.
- Fresh valid quote rows: 5,134; nine fixtures with fresh odds; all nine have complete 1X2 triplets.
- Complete fixture-provider-bookmaker 1X2 triplets: 325; 67 named bookmakers.
- 48 stale quote rows were rejected. G4 is operational availability, not a profitability claim. Every candidate still needs its exact fresh market/selection quote and EV >= +3%.

## Official G6 — BLOCKED

- Workflow run #310 / Actions run `52971371784`, generated `2026-12-31T13:16:19Z`.
- Gate: `G6_BLOCKED`.
- Reasons: `NO_GLOBAL_COUPON`, `NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT`, `NO_GLOBAL_SETTLEMENT_IN_LAST_24H`.
- Official GLOBAL coupons: 0; verified dual-source coupon results: 0; official settlements in last 24h: 0.
- Do not create synthetic coupons, match results, settlements or wallet entries. Zero financial mismatches with zero settlements is not a PASS.

## OddsPapi historical market evidence dependency

- Last recorded importer phase: `not_started`; scheduler status: `deferred`.
- Reason: `ODDSPAPI_REQUEST_QUOTA_EXHAUSTED_WAITING_FOR_RESET`.
- Historical fixtures queried: 0; historical odds requests: 0; quotes saved: 0.
- Recorded resume: `2027-01-01T00:00:00Z` = **2027-01-01 01:00 Europe/Brussels**.
- The five-minute importer is deployed; this is not proof it has started. After reset, verify its persisted cursor, full 42-window discovery and exact provider fixture links. Preserve ordered teams, competition, settled result and source timestamp strictly before kickoff.
- Require at least 30 unique complete historical 1X2 development fixtures before choosing any market-aware blend. Never use validation or untouched holdout to select parameters.
- OddsRelay remains a late-2026 archive that does not cover development; TipsAudit source audit #20 completed SUCCESS but has not supplied an accepted replacement development quote sample.

## Stage 3 engineering progress calculation

The same six equally weighted workstreams are used. Model-fit engineering work rises from 30% to 35% because the independent Dixon–Coles and efficient Elo challengers have now both been implemented, CI-tested and evaluated on production owner-history partitions. This is not a model-quality PASS.

| Workstream | Progress | Evidence |
|---|---:|---|
| Archive history, D1 indexes and read optimization | 100% | Official G3 shared archive read COMPLETE; 1,225 rows, no source truncation |
| OddsPapi discovery/importer/scheduler readiness | 80% | Importer and 42-window discovery deployed; actual historical backfill deferred by provider quota |
| G3 audit, diagnostic and reporting | 100% | Official post-#845 audit #101 complete; new DC and Elo shadow reports present |
| Model market-fit/tuning | 35% | DC and optimized Elo challengers implemented and benchmarked; both fail unchanged market acceptance; development market quotes 0 |
| G4 fresh prematch odds | 100% | Official post-deploy G4 #378 PASS |
| G6 actual coupon/settlement evidence | 0% | No official GLOBAL coupon lifecycle or dual-source settlement evidence |

Arithmetic: (100 + 80 + 100 + 35 + 100 + 0) / 6 = **69.17%**, rounded to **69%**. This measures engineering work only; Stage 3 business acceptance remains BLOCKED.

## Acceptance and release decision

1. Confirm OddsPapi resumes after 2027-01-01 01:00 Europe/Brussels and verify exact development fixture/quote mapping and timestamps.
2. Keep parameter selection strictly on development; re-run G3 only when there is a sufficient development market sample.
3. Require existing Brier/log-loss/ECE limits against both historical baseline and market on validation and untouched holdout.
4. Keep G4 per-candidate six-hour exact-quote and EV >= +3% requirements.
5. Require a genuine official GLOBAL coupon lifecycle, dual-source results and correct exactly-once stake/return/refund settlement for G6.
6. Do not enable GLOBAL automatic coupon generation until G3, G4 and G6 independently PASS.

No market model shadow is promoted to production. No odds, bookmaker, probability, EV, coupon, stake, bankroll or settlement rule is relaxed.
