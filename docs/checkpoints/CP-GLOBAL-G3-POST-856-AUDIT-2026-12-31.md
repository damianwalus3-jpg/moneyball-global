# MONEYBALL GLOBAL — Stage 3 checkpoint after PR #851–#857 and G3/G4/G6 audit

Date: 2026-12-31
Branch base: `main`
Base commit: `55271fa3328b46064b7779064cdb51e8df6b2f41`

## Deployed changes and verification

- PR #851 merged: OddsPapi archive-floor eligibility reporting by chronological split; CI #4758 passed.
- PR #852 merged: read-only discovery-budget estimator includes 36 nine-day windows plus one market-catalogue call; compares the 37 required quota-metered requests with the protected reserve of 80. CI #4756 passed.
- PR #853 merged: xG blend shadow with four weights, development-only selection and leakage guards. CI #4758 passed.
- PR #854 merged: stable chronological ordering of eligible OddsPapi targets; development fixtures are discovered/imported before validation and untouched holdout. PR CI #4760 and post-merge Main CI #4762 passed; Cloudflare deploy #2101 passed.
- PR #855 merged: league-normalized Poisson shadow, using at least 30 prior league results and the three-hour result-availability cutoff. Development-only parameter selection; validation and holdout are evaluation-only. PR CI #4764 passed.
- PR #856 merged: six-candidate draw probability calibration shadow; development-only selection; validation/holdout and market comparisons remain evaluation-only. PR CI #4766 passed.
- PR #857 merged: extended the existing full-report G3 benchmark test timeout to 15 seconds without changing its assertions. It fixes the CI timeout caused by the larger diagnostic suite. PR CI #4767 passed.
- Latest main CI #4769: SUCCESS.
- Latest Cloudflare production deploy #2104: SUCCESS.
- Latest TipsAudit #26: SUCCESS, diagnostic only.
- Latest main commit: `55271fa3328b46064b7779064cdb51e8df6b2f41`.

## Official post-deploy audits

### G3 — report complete, business acceptance still blocked

- Owner G3 audit #113 / run `52981540855`, generated `2026-12-31T14:26:53.460Z`: workflow SUCCESS, report COMPLETE, diagnostic-only; source rows 3,253 with no truncation; shared archive history 1,225 rows, COMPLETE.
- Owner-verified history targets: 1,803. Chronological split: development 1,081, validation 361, untouched holdout 361. Forecasts evaluated: 364/304/317.
- Gate: `BLOCKED_MODEL_OR_SAMPLE`.
- Development market quotes: **0**. Validation market sample: 52. Untouched holdout market sample: 117. Complete bookmaker triplets: 995.
- Primary model vs market, same fixture sample:
  - Validation Brier: 0.597337 vs 0.583911; difference +0.013426 (allowed +0.01).
  - Validation log-loss: 1.004424 vs 0.986851; difference +0.017573 (allowed +0.02).
  - Untouched holdout Brier: 0.626744 vs 0.589412; difference +0.037333 (allowed +0.01).
  - Untouched holdout log-loss: 1.040591 vs 0.984795; difference +0.055796 (allowed +0.02).
  - ECE remains inside the configured market tolerance. Brier and log-loss still fail, particularly on untouched holdout.
- Primary model still beats the historical baseline on both later partitions; that does not substitute for the required market comparison.

### OddsPapi archive feasibility and budget

- History floor: `2026-01-01T00:00:00Z`.
- Eligible targets: 1,774 (1,052 development + 361 validation + 361 holdout).
- Discovery plan: 36 non-overlapping nine-day windows plus one market-catalogue request = **37 / 80** protected quota-metered requests.
- Windows fit within one discovery step (42-window per-step capacity).
- Development: 1,052 of 1,081 targets (97.3%) are on/after the history floor; 29 targets precede it. Validation 361/361 and holdout 361/361 are on/after the floor.
- This is date eligibility, not proof of provider fixture availability or saved quotes.
- At audit time the OddsPapi importer was still `not_started`: zero discovery windows queried, zero historical requests, zero fixtures with triplets and zero quotes saved. Scheduler remains deferred until `2027-01-01T00:00:00Z` (01:00 Europe/Brussels).
- The importer now processes exact eligible target fixtures in chronological order, so development is prioritized ahead of validation and holdout. It retains bounded retries, resumable cursors, exact fixture matching, free-plan checks and provider pacing.
- No provider quota was bypassed and no synthetic odds were used.

### New diagnostic challenger results

- League-normalized Poisson: 9 candidate settings; chosen recency half-life 365 days and venue shrinkage 8 on development. Coverage: 355 development, 303 validation, 314 holdout. It **does not** meet the unchanged model/market rules; validation same-sample Brier/log-loss 0.636359/1.060212 vs market 0.592468/0.998856; holdout 0.637874/1.054130 vs market 0.590744/0.986734. Not promoted.
- Draw calibration: 6 candidates; selected multiplier 1.0, meaning no probability adjustment. It does not meet the unchanged model/market rules and is not applied to live scanning.
- xG blend: insufficient development xG; 0/1,081 development targets have complete xG for both teams. No weight selected.
- Dixon–Coles/temperature and Elo shadows also remain diagnostic-only and fail the unchanged market acceptance rules.
- No model challenger has been promoted. Live forecast defaults and all coupon gates remain unchanged.

### G4 — PASS (availability only)

- Audit #390 / run `52981540930`: SUCCESS.
- Fresh valid quote rows: 5,136; 9 scheduled GLOBAL fixtures in the seven-day horizon; 67 bookmakers; 325 complete fixture/provider/bookmaker 1X2 triplets; 48 stale quote rows rejected.
- G4 verifies operational quote availability, not profitability. A candidate still needs its exact fresh quote and EV >= +3%.

### G6 — BLOCKED

- Audit #322 / run `52981540850`: workflow SUCCESS, business gate `G6_BLOCKED`.
- Zero official GLOBAL coupons, zero verified dual-source GLOBAL results and zero official settlements in the last 24 hours.
- Zero finance mismatches with zero settlement records is not a pass. Do not fabricate coupons, results, settlements or ledger entries.

## Progress accounting

Stage 3 engineering readiness: **70.83% (71% rounded)**.

Equal-weight workstream ledger:
- Archive history / D1 optimization: 100%
- OddsPapi discovery/importer/scheduler readiness: 90% (raised from 85% after deployed quota-budget preflight and development-first chronological import ordering; provider import itself has not yet run)
- G3 diagnostics/reporting: 100%
- Model fit/tuning: 35% (unchanged because none of the new challengers passed the unchanged market rules; xG data coverage is zero)
- G4 fresh prematch odds: 100%
- G6 coupon/settlement evidence: 0% (no real official GLOBAL coupon lifecycle or settlement evidence)

Mean: `(100 + 90 + 100 + 35 + 100 + 0) / 6 = 70.83%`.

This is engineering readiness, **not Stage 3 business acceptance**. G3 and G6 remain blocked. GLOBAL automatic coupon generation remains disabled. No model or coupon threshold was weakened and no financial records were modified.

## Remaining work to 75% and Stage 3 acceptance

1. After the OddsPapi monthly reset, verify free-plan/account access and actual discovery responses; confirm exact fixture identity (country, competition, home/away order and kickoff).
2. Import real pre-kickoff 1X2 quotes with valid source timestamps; preserve bookmaker cursors and idempotent writes.
3. Obtain at least 30 distinct development fixtures with complete timestamp-valid market evidence before market-aware tuning.
4. Tune only on development; preserve validation and untouched holdout. A model change is not promoted unless all unchanged Brier, log-loss and ECE rules pass against both baseline and market in both later partitions.
5. Keep G4 exact-quote freshness and EV >= +3%.
6. G6 requires an actual controlled GLOBAL coupon lifecycle, independently verified results and exactly-once stake/return/refund accounting. No synthetic evidence.



## Supplementary historical-odds source review — 2026-12-31

- The vendor's Asia/Africa timestamped opening/closing pack is a plausible partial source for **142 date-eligible G3 development targets**: 104 Morocco Botola Pro and 38 Algeria Ligue 1 targets. It does not list Morocco Botola 2 (111 targets); 26 Botola Pro/Algeria targets are after the vendor's Nov 30, 2026 archive end.
- This is a feasibility upper bound, not verified fixture coverage. A free custom sample is available up to 25 owner-listed matches; it is insufficient to pass the 30-development-fixture acceptance minimum by itself. Full archive is advertised at USD 1,490; custom extraction may cost less, with quote required.
- No sample requested, no vendor contact, no purchase and no import. Owner fixture identities must not be sent externally without approval. Do not change Stage 3 readiness from 70.83% based on this lead.


### Clarification from the public sample schema

- The free public Asia/Africa repository is a 20-match evaluation sample, not the entire seven-league archive. It shows the custom timestamped format: match, opening/closing odds, odds-update ticks, UTC timestamps, Phase (Pre-match/In-play) and Match_ID linkage.
- The source README defines a pre-match quote by no score and timestamp before the kickoff anchor; closing is the last valid pre-match quote. This is a plausible G3 contract, but row-level identity/timestamp/1X2 checks remain mandatory.
- The vendor's separate USD 1,490 price applies to the 90-competition All-in-One archive; price for the smaller Asia/Africa pack or a custom target extract is not publicly established. No contact or purchase has occurred.
