# MONEYBALL GLOBAL — final Stage 3 verification after PR #859

Date: 2026-12-31
Main commit: `1a664f6f641d251376edec53194c5fd5f573bdd6`

## Code, documentation and production verification

- PR #851–#858 merged before this checkpoint; PR #859 also merged, documenting the Olivier Sports Data source review and exact G3 competition overlap.
- PR #859 CI #4773: SUCCESS.
- Main CI #4774 / run `52983538773`: SUCCESS.
- Cloudflare production deploy #2106 / run `52983538900`: SUCCESS.
- PR #858 checkpoint and PR #859 source review are recorded in `docs/PROJECT_STATE.md` and `docs/checkpoints/CP-GLOBAL-G3-HISTORICAL-ODDS-SOURCE-REVIEW-2026-12-31.md`.

## Latest official audits

### G3 — complete report, acceptance BLOCKED

- Owner G3 audit #115 / run `52983870701`, generated `2026-12-31T14:42:51.585Z`: workflow SUCCESS, report COMPLETE, business gate `BLOCKED_MODEL_OR_SAMPLE`.
- Owner-verified history targets: 1,803; chronological split: development 1,081, validation 361, untouched holdout 361.
- Forecasts evaluated: 364 development, 304 validation, 317 untouched holdout.
- Shared archive history: 1,225 rows, read COMPLETE, source rows fetched 3,253 with no truncation.
- Owner-linked quote rows: 3,114 across 191 distinct target fixtures; **0 development targets have historical market quotes**.
- Market-comparison fixtures: 169 total, 52 validation and 117 untouched holdout; 995 complete bookmaker triplets.

Primary model vs market on the exact same fixture sets:
| Split / metric | Model | Market | Difference | Allowed |
|---|---:|---:|---:|---:|
| Validation Brier | 0.597337 | 0.583911 | +0.013426 | +0.010000 |
| Validation log-loss | 1.004424 | 0.986851 | +0.017573 | +0.020000 |
| Holdout Brier | 0.626744 | 0.589412 | +0.037333 | +0.010000 |
| Holdout log-loss | 1.040591 | 0.984795 | +0.055796 | +0.020000 |

ECE remains within the configured market tolerance, but Brier and log-loss fail, particularly on untouched holdout. The model still beats the historical baseline in the later partitions; that does not replace the required market comparison.

### Diagnostic challengers — not promoted

- Recency/venue: 15 candidates, selected 180-day half-life / venue shrinkage 8 on development only.
- Dixon–Coles / temperature: 25 candidates, selected rho +0.05 and temperature 1.35 on development only.
- Elo: four candidate weights; remains shadow-only.
- xG blend: insufficient development xG, zero targets with complete paired xG data.
- League-normalized Poisson: nine candidates, selected 365-day half-life / venue shrinkage 8; model-vs-market rules fail.
- Draw calibration: six multipliers; selected 1.0, meaning no adjustment.
- Market blend: insufficient development evidence; zero development fixtures with market quotes.
- Every challenger is diagnostic-only; none is applied to live predictions. Validation and untouched holdout remain evaluation-only. No model or coupon threshold was weakened.

### OddsPapi historical import

- History floor: `2026-01-01T00:00:00Z`.
- Eligible targets: 1,774.
- Discovery: 36 non-overlapping nine-day windows plus one market-catalogue call = **37/80** protected quota-metered requests. The one-pass window limit is 42.
- Development: 1,052/1,081 dates fall on or after the provider's history floor; 29 predate it.
- Validation and holdout: 361/361 dates each fall on or after the provider floor.
- Importer state at audit time: `not_started`; zero windows queried, zero historical requests, zero triplets and zero quotes saved.
- Scheduler resume: `2027-01-01T00:00:00Z` = 01:00 Europe/Brussels. The first eligible five-minute Cron slot is expected after that time, subject to secret/account/free-plan/owner guards and provider access.
- The importer now orders eligible target fixtures chronologically so development is processed before validation and holdout. This is a safeguard, not evidence that the provider supplies the exact fixture.

### Olivier Sports Data — targeted external-source lead

G3 #115 reports 122 Botola Pro, 111 Botola 2 and 46 Algeria Ligue 1 development fixtures. Public source documentation lists Algeria's Ligue Professionnelle 1 and Morocco's Botola Pro among its seven Asia/Africa leagues; Botola 2 is not listed.

- The dedicated Asia/Africa package is listed at **USD 499**. The vendor README says 17,329 matches from seven top flights (including Morocco Botola Pro and Algeria Ligue Professionnelle 1) from 2016-08-28 to 2026-09-27, with coverage through 2026-09-30.
- For this **$499 Asia/Africa package**, the target-month breakdown gives 53 Botola Pro + 11 Algeria development fixtures through 2026-09-30 = **64 date-eligible candidates (5.9% of 1,081)**, before checking exact fixture IDs, bookmaker rows and complete 1X2.
- The separate **$1,490 All-in-One** archive has 90 competitions and an advertised end date of 2026-11-30. It includes the seven Asia/Africa leagues among 90 competitions. For that wider horizon, 104 Botola Pro + 38 Algeria = **142 date-eligible candidates (13.1%)**, still only an upper bound and not actual quote coverage.
- The $1,490 price applies to the All-in-One, not the $499 dedicated Asia/Africa package. A smaller custom extract may be quoted separately; no written custom price has been received.
- The seller's public sample repository contains 20 matches and exposes custom-file tables joined by Match_ID. The timestamped table schema includes bookmaker, market, phase, UTC timestamp, 1X2 prices and suspension flag; pre-match is distinguished from in-play and closing is the last valid pre-match quote.
- The seller offers a free custom sample of up to 25 owner-listed matches. A larger custom extract requires written confirmation of coverage, licence and price.
- No vendor contact, purchase, sample request, fixture-identity disclosure or quote import has occurred. Owner fixture identities are not sent externally without approval.
- The 25-match sample alone cannot pass the 30-distinct-development-fixture acceptance minimum. It is a parser/matching/coverage smoke test; a larger custom extract would be needed if the sample proves viable.

### G4 — PASS (availability only)

- Audit #392 / run `52983870655`: SUCCESS, business gate PASS.
- 5,136 fresh valid quote rows, 9 scheduled GLOBAL fixtures in the seven-day horizon, 67 bookmakers and 325 complete fixture/provider/bookmaker 1X2 triplets. 48 stale rows rejected.
- G4 is not a profitability claim. Each live coupon candidate still requires its exact fresh quote and EV >= +3%.

### G6 — BLOCKED

- Audit #324 / run `52983870670`: workflow SUCCESS, business gate `G6_BLOCKED`.
- Zero official GLOBAL coupons, zero verified dual-source GLOBAL results, zero official settlements in last 24 hours.
- Zero finance mismatches with no real settlement rows is not a pass. No synthetic coupon, result or ledger entry may be created.

## Engineering readiness — exact ledger

Stage 3 engineering readiness: **70.83% (71% rounded)**.

Equal-weight workstream mean:
- Archive history / D1 optimization: 100%
- OddsPapi discovery/importer/scheduler readiness: 90%
- G3 diagnostics/reporting: 100%
- Model fit/tuning: 35%
- G4 fresh prematch odds: 100%
- G6 coupon/settlement evidence: 0%

`(100 + 90 + 100 + 35 + 100 + 0) / 6 = 70.83%`.

This is engineering readiness, not Stage 3 business acceptance. G3 and G6 remain blocked. GLOBAL coupon generation remains disabled. No market threshold, EV >= +3%, quote freshness, sample minimum, bookmaker rule, settlement rule or write guard has been loosened.

## What remains before 75% and Stage 3 acceptance

1. After the OddsPapi reset, verify actual provider free-plan/account access and discovery responses; check exact fixture identity (country, competition, ordered teams and kickoff).
2. Import real pre-kickoff 1X2 with source timestamps. Reach at least 30 distinct development fixtures with complete timestamp-valid market evidence before market-aware tuning.
3. For the Olivier archive lead, obtain an owner-approved free 25-match sample, run exact one-to-one fixture and quote timestamp checks, then request a custom-extract price/licence. Do not count it as coverage before the rows are audited.
4. Tune only on development; freeze the chosen model; require the unchanged Brier, log-loss and ECE rules against baseline and market on both validation and untouched holdout.
5. Keep G4 exact-quote freshness and EV >= +3%.
6. G6 requires an actual official GLOBAL coupon lifecycle, independently verified results and exactly-once stake/return/refund accounting.

