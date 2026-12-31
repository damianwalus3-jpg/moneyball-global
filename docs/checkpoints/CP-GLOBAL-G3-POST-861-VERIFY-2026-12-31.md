# MONEYBALL GLOBAL — Stage 3 verification after PR #861

Date: 2026-12-31
Main commit: `23782cbac2aefb1fa0bad17941e2208147b95fac`

## Code and production verification

- PR #861 merged the Olivier-compatible manual CSV importer.
- PR CI #4780: SUCCESS; Main CI #4781: SUCCESS; Cloudflare production deploy #2108: SUCCESS.
- The parser selects one named book's own FT 1/X/2 Close columns and matching UTC Close_Time; supported presets: Bet365, Pinnacle, Unibet, Betfair Sportsbook, Betsson.
- The parser preserves `Match_ID`, `Kickoff_UTC`, country, competition, source bookmaker and price timestamp. Exact ordered teams, exact country/competition and scheduled kickoff within ±4 hours are required. No partial-team/date-only link is introduced for a source with exact kickoff.
- Import remains manual, authenticated and owner-scoped. The application does not fetch files, contact the seller, disclose fixture lists or purchase a dataset. It imports only after the owner uploads a CSV and explicitly starts the import.
- PR #862 adds mobile-ready presets and links for bookmaker selection; its CI is separate from the deployed parser.

## Latest G3 / G4 / G6 evidence

### G3 — report complete, business acceptance BLOCKED

- Owner G3 audit #117 / run `53019194892`, generated `2026-12-31T18:43:34.773Z`: workflow SUCCESS, report COMPLETE, gate `BLOCKED_MODEL_OR_SAMPLE`.
- Owner-verified targets: 1,803; chronological split development 1,081, validation 361, untouched holdout 361; forecasts 364/304/317.
- Shared archive history 1,225 rows, read COMPLETE; source rows fetched 3,253 with no truncation.
- Current linked market evidence: 3,114 prematch 1X2 quote rows across 191 targets; **zero development targets with market quotes**. Market comparison remains 52 validation /117 untouched holdout, 995 complete bookmaker triplets.
- ODDS archive matcher scanned 848 archive match rows: five same-scope ordered team-pair candidates, three rejected kickoff mismatches, two unique links, zero ambiguous targets. These two links do not change development market quote coverage.
- Primary model continues to beat the historical baseline but fails the untouched-holdout market tolerances: Brier gap +0.037333 (limit +0.01), log-loss gap +0.055796 (limit +0.02). ECE remains inside tolerance. No challenger is promoted.

### G4 — PASS (availability only)

- Audit #394 / run `53019194896`: SUCCESS, business gate PASS.
- 5,136 fresh valid quote rows; 9 scheduled GLOBAL fixtures in the seven-day horizon; 67 bookmakers; 325 complete fixture/provider/bookmaker 1X2 triplets; 48 stale quote rows rejected.
- G4 does not prove profitability; each live candidate still requires its exact fresh quote and EV >= +3%.

### G6 — BLOCKED

- Audit #327 / run `53019194890`: workflow SUCCESS, business gate `G6_BLOCKED`.
- Zero official GLOBAL coupons, zero verified dual-source results and zero official settlements in last 24 hours. Zero finance mismatches with no actual settlement rows is not a pass.

## Current historical-odds sources — corrected product distinction

### Dedicated timestamped Asia/Africa pack — USD 499

- Product: https://sportsdataolivier.gumroad.com/l/gxvqou
- 17,329 matches across seven top flights (Japan J1, South Korea K League 1, China Super League, Saudi Pro League, Morocco Botola Pro, Algeria Ligue Professionnelle 1, Tunisia Ligue 1), from 2016-08-28 through 2026-09-30.
- 31,454,431 timestamped prices; pre-match and in-play; five named books (Bet365, Pinnacle, Unibet, Betfair, Betsson) plus 37 snapshot books. Opening and closing for each bookmaker/market have their own recorded time.
- Format: ZIP, four CSV + four XLSX + 35 CSV.GZ files, about 375 MB. Single-commercial-user licence; no raw redistribution/resale.
- G3 development date eligibility: 53 Botola Pro +11 Algeria = at most **64 candidates (5.9% of 1,081)**. This is only an upper bound; it is not proof of exact matches or a complete named-book 1X2 board. Botola 2 (111 targets) is not in this pack.
- Public sample: 20 matches; sample link/schema: https://huggingface.co/datasets/oliviersportsdata/Asia-Africa-Football-Timestamped-Odds-Pinnacle-Match-Stats. This is parser smoke-test material only and does not meet the 30-distinct-development-fixture acceptance minimum.
- No vendor contact, purchase, sample request, owner fixture disclosure or quote import has occurred.

### All-in-One 90 competitions — USD 1,490

- Product: https://sportsdataolivier.gumroad.com/l/ylkgqx
- 201,825 matches in 90 competitions through 2026-11-30; named opening/closing bookmaker prices with UTC recorded times.
- For the same two G3 development competitions, the longer archive horizon gives at most 104 Botola Pro +38 Algeria = **142 date-eligible candidates (13.1%)**. Again, this is only an upper bound, not verified quote coverage.

### World Football Master — USD 199, not approved for G3

- Product: https://sportsdataolivier.gumroad.com/l/kbrrpi
- 564,786 matches in 139 competitions and 75 countries, March 1998–April 27, 2026. Its 1X2 is OddsPortal average closing prices; the product documentation does not establish per-price UTC timestamps and a single named bookmaker.
- It is not accepted as G3 historical market evidence because it cannot prove the required immutable source timestamp and named-book 1X2 snapshot.

## Import limits and usage

- The new parser accepts the Asia/Africa one-match-per-row closing layout and selects exactly one named bookmaker's close 1/X/2 and close time. It does not merge multiple bookmakers into one triplet.
- CSV import API limit is 4 MB and 5,000 rows per request; the 375 MB ZIP cannot be uploaded directly. Use an owner-approved target-specific extract or safely separated CSV chunks, then repeat for each required bookmaker.
- For each imported row, the source timestamp must be strictly before kickoff and within the existing 14-day quote-age rule. The owner target must match exact country, competition, ordered home/away and kickoff within ±4 hours.
- If any exact identity or source time fails, the row is rejected. No source timestamps are fabricated; no post-kickoff quote is accepted.

## Progress accounting

Stage 3 engineering readiness remains **70.83% (71% rounded)**.

Equal-weight workstream mean:
- Archive history / D1 optimization: 100%
- OddsPapi discovery/importer/scheduler readiness: 90%
- G3 diagnostics/reporting: 100%
- Model fit/tuning: 35%
- G4 fresh prematch odds: 100%
- G6 coupon/settlement evidence: 0%

`(100 + 90 + 100 + 35 + 100 + 0) / 6 = 70.83%`.

This is engineering readiness, not Stage 3 business acceptance. G3 and G6 remain blocked. GLOBAL automatic coupon generation remains disabled. No model or coupon threshold has been weakened.

## Next acceptance criteria

1. After OddsPapi reset at `2027-01-01T00:00:00Z` (01:00 Brussels), verify free-plan account access, actual discovery responses, exact fixture matches and real pre-kickoff timestamps.
2. Reach at least 30 distinct development fixtures with complete timestamp-valid market evidence before market-aware tuning.
3. If an Olivier file is provided by the owner, import only target rows and verify exact match/book/UTC time; keep validation and untouched holdout evaluation-only.
4. Tune only on development and require unchanged Brier/log-loss/ECE limits against baseline and market in both later partitions.
5. Keep G4 exact-quote freshness and EV >= +3%.
6. G6 requires an actual official GLOBAL coupon lifecycle, independently verified results and exactly-once settlement. Do not synthesize coupons, results or ledger rows.
