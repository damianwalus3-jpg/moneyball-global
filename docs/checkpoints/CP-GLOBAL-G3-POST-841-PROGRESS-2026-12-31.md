# MONEYBALL GLOBAL — G3 post-PR #841 and Stage 3 progress — 2026-12-31

## Current Stage 3 engineering progress

**68%** (rounded). This is an engineering-work estimate, not a gate PASS or coupon-release approval. It uses the same six equally weighted workstreams as the previous 67% checkpoint:

| Workstream | Progress | Evidence |
|---|---:|---|
| Archive history, D1 indexes and read optimization | 100% | PR #826, #832, #840 and post-#841 audit: shared archive rows COMPLETE |
| OddsPapi discovery/importer/scheduler readiness | 80% | PR #833 and #836 merged and deployed; actual historical backfill deferred until provider quota reset |
| G3 audit, diagnostic and reporting | 100% | PR #823, #824, #835; post-#841 G3 artifact generated successfully |
| Model market-fit/tuning | 30% | Recency and market-blend shadows exist, but no development market quotes and market gate still fails |
| G4 fresh prematch odds | 100% | Latest post-#841 G4 report PASS |
| G6 actual coupon/settlement evidence | 0% | Latest post-#841 G6 report BLOCKED: no official coupon/dual-source settlement |

Arithmetic: (100 + 80 + 100 + 30 + 100 + 0) / 6 = 68.33%, rounded to **68%**.

## Current production commit and verified CI/deploy

- Main commit: `dfc9779031b89fdf2d6e1f35d94aa55cd5c19fc7`.
- PR #841 merged: availability-aware last-17 selection fix.
- Moneyball CI run `52966488960`: SUCCESS.
- Cloudflare deploy run `52966489013`: SUCCESS.
- Owner G3 audit run `52966713550`: workflow SUCCESS.
- G4 audit run `52966713608`: workflow SUCCESS, business gate PASS.
- G6 audit run `52966713686`: workflow SUCCESS, business gate BLOCKED.

Relevant merged changes:
- PR #832 — add exact country/competition D1 archive indexes.
- PR #833 — schedule OddsPapi historical imports every five minutes.
- PR #835 — market-blend challenger selected only on development; shadow only.
- PR #836 — discover all 42 OddsPapi historical date windows in one pass.
- PR #839 — skip unchanged D1 migrations and D1 verification queries on code-only deploys; manual deploy/migration runs full checks.
- PR #840 — load shared G3 archive history once per exact competition rather than once per small target batch.
- PR #841 — preserve production availability filtering before selecting the latest 17 team matches.

## Latest G3 audit after PR #841

Artifact from run `52966713550`; generated `2026-12-31T12:43:14.023Z`.

- Audit status: COMPLETE (read-only audit ran successfully).
- Shared archive history rows loaded: **1,225**.
- Shared archive read status: `COMPLETE`; no read error.
- Development: 1,081 targets, **364 evaluated**.
- Validation: 361 targets, **304 evaluated**.
- Untouched holdout: 361 targets, **317 evaluated**.

| Partition | Model Brier | Model log-loss | Market Brier | Market log-loss |
|---|---:|---:|---:|---:|
| Validation, same market-covered fixtures | 0.597337 | 1.004424 | 0.583911 | 0.986851 |
| Untouched holdout, same market-covered fixtures | 0.626744 | 1.040591 | 0.589412 | 0.984795 |

Market-covered sample: validation 52, holdout 117; complete bookmaker triplets 995. There are **zero development targets with historical market quotes**.

G3 gate remains `BLOCKED_MODEL_OR_SAMPLE`. The current Poisson model beats the historical baseline but is outside the permitted Brier/log-loss tolerance versus the owner-verified market on validation and holdout.

### Diagnostic challengers

- Recency/venue shadow: 15 candidates selected only on development; selected half-life 180 days and venue shrinkage 8. Holdout Brier 0.627247, worse than market 0.589412 and slightly worse than the primary model 0.625127. Not promoted.
- Market-blend shadow: `INSUFFICIENT_DEVELOPMENT_MARKET_QUOTES`; development quote sample 0, selected weight null. It is not applied live.
- Both shadows explicitly keep validation and untouched holdout out of parameter selection.

## OddsPapi import state and next automatic work

Latest G3 audit records:
- OddsPapi status/phase: `not_started`.
- Scheduler status: `deferred`.
- Reason: `ODDSPAPI_REQUEST_QUOTA_EXHAUSTED_WAITING_FOR_RESET`.
- Resume time: `2027-01-01T00:00:00.000Z` (01:00 Europe/Brussels).
- Historical fixtures queried: 0; historical odds requests: 0; quotes saved: 0.

The five-minute UTC cron slot is live in Worker code (minutes where UTC minute modulo 5 equals 2). Each invocation remains capped at 18 historical calls with 3.2-second per-call delay and three bookmaker slugs maximum. The one-time discovery phase is capped at 42 nine-day windows in a single pass, 550 ms per-call delay, one market catalogue plus at most 42 discovery calls, all within the protected 80-request G3 monthly reserve. The 30-minute discovery cooldown remains separate from the five-minute historical-odds backfill.

After quota reset, the scheduler should initialize the importer on the next eligible five-minute slot; the actual run must still be confirmed in a new G3 artifact. Expected runtime for the 1,081 development targets is about five hours at 18 fixtures per five-minute slot, after discovery and subject to exact fixture matches and bookmaker history availability. This is a throughput estimate, not a guarantee of full coverage.

OddsRelay remains complete but does not cover development:
- archive window: 2026-11-16 to 2026-12-28;
- 525 targets, 209 mapped, 316 unmapped;
- 5,412 quote rows saved; 902 complete bookmaker triplets;
- 5,400 tokens spent, 44,600 remaining.
Do not treat this late-November/December archive as development training evidence; don't remap by approximate names.

## G4 and G6 latest reports

### G4 — PASS

Run `52966713608`, report generated `2026-12-31T12:43:17.640Z`.
- 5,134 fresh valid quote rows in window.
- 9 fixtures with fresh odds; all 9 have a complete 1X2 triplet.
- 325 complete fixture-provider-bookmaker 1X2 triplets.
- 67 named bookmakers observed.
- G4 is operational availability only; every actual candidate still needs a fresh exact-market price and EV >= +3%.

### G6 — BLOCKED

Run `52966713686`.
- Official GLOBAL coupons: 0.
- Dual-source verified match results: 0.
- Official settlements in last 24h: 0.
- Gate: `G6_BLOCKED`.

Do not create fake coupons, outcomes or wallet ledger rows to make this gate pass.

## Remaining work to reach Stage 3 acceptance

1. After 2027-01-01T00:00:00Z UTC, confirm the first OddsPapi importer slot initializes discovery on the deployed Worker.
2. Confirm all 42 discovery windows complete within the protected monthly quota; inspect exact provider fixture matches and unmatched targets.
3. Confirm historical 1X2 requests run on the five-minute schedule and save exact pre-kickoff timed triplets for the 2024+ target list (the OddsPapi historical archive itself begins 2026-01-01).
4. Require at least 30 unique development fixtures with complete verified 1X2 market data before selecting a market-blend weight. Do not select weights from validation/holdout.
5. Re-run owner G3 on the full development/validation/untouched-holdout split. G3 must meet the existing Brier/log-loss/ECE tolerances vs market on both validation and untouched holdout.
6. Only after independent G3 PASS, keep G4 PASS, and observe a legitimate official coupon cycle with dual-source result verification and correct exactly-once settlement to pass G6.

## Release decision

- Do not enable the GLOBAL coupon generator yet.
- Do not promote the 180/8 recency shadow or market-blend challenger to live.
- Do not relax the existing EV, bookmaker, odds freshness, stake, or settlement rules.
- Stage 3 engineering progress: **68%**.
- Stage 3 business acceptance: **not complete** until G3 and G6 both independently pass.
