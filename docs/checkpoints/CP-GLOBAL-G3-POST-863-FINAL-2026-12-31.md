# MONEYBALL GLOBAL — final Stage 3 status after PR #865

Date: 2026-12-31
Latest main SHA: `c70a56ce371cad95425f259d8a1171e9d6546e84`

## Delivered and verified code

- PR #861: timestamped Olivier CSV support; selected bookmaker's own Close 1/X/2 and UTC close timestamp; preserve Match_ID/Kickoff_UTC; exact country, competition, ordered teams and kickoff ±4h.
- PR #862: Android/mobile source and bookmaker presets; corrected product price/source distinction; public 20-match sample linked as smoke-test only.
- PR #863: up to 50 CSV files selected at once; each remains <=4 MB; sequential authenticated uploads; backend still enforces <=5,000 rows/file; aggregated reporting and clear partial-completion behavior. Different bookmakers are kept separate.
- PR #864: normalize the source's timestamp formatting and correct product details.
- PR #865: test the exact public Pinnacle sample fixture row and refresh documentation to G3 #122, G4 #399, G6 #331.
- PR #861 PR CI #4780, Main CI #4781 and deploy #2108: SUCCESS.
- PR #862 PR CI #4788, Main CI #4789 and deploy #2109: SUCCESS.
- PR #863 PR CI #4790, Main CI #4791 and deploy #2110: SUCCESS.
- PR #864 PR CI #4796, Main CI #4798 and deploy #2111: SUCCESS.
- PR #865 PR CI #4800, Main CI #4801 and deploy #2112: SUCCESS.
- Files must be manually provided by the owner as CSV chunks of at most 4 MB and 5,000 rows per request (up to 50 chunks in one batch). Nothing was purchased, fetched from the vendor or imported.

## Latest G3 audit — #122

- Run `53026437323`; generated `2026-12-31T19:36:19.630Z`; status COMPLETE; business gate `BLOCKED_MODEL_OR_SAMPLE`; read-only diagnostic; provider requests = 0.
- 3,259 owner history source rows fetched, not truncated; shared archive read 1,225 rows COMPLETE; 1,803 G3 targets.
- Chronological partitions: development 1,081, validation 361, untouched holdout 361. Forecasts evaluated: 364,304,317.
- Owner market quote evidence: 3,114 rows across 191 targets; zero development targets with market quotes. Market comparison fixtures 169 total: 52 validation and 117 holdout; 995 complete bookmaker triplets.
- ODDS archive matching reviewed 848 rows; five same-scope ordered team-pair candidates; three rejected kickoff mismatches; two unique links; no ambiguous candidates. No new development market sample.
- Validation same-sample model vs market: Brier 0.597337 vs 0.583911 (gap +0.013426; permitted +0.01); log-loss 1.004424 vs 0.986851 (gap +0.017573; permitted +0.02). Untouched holdout: Brier 0.626744 vs 0.589412 (gap +0.037333; permitted +0.01); log-loss 1.040591 vs 0.984795 (gap +0.055796; permitted +0.02). Holdout misses both main tolerances.
- TipsAudit: 9,663 source rows, 9,594 valid, 69 rejected, zero exact fixture candidates; import unauthorized.

## OddsPapi / OddsRelay

- OddsPapi historical floor 2026-01-01; 1,774 eligible targets; 36 nine-day date windows + one market catalogue request = 37/80 protected monthly budget. Import remains `not_started`, with zero windows queried, zero historical requests, zero triplets and zero saved quotes. Scheduler resume `2027-01-01T00:00:00Z` / 01:00 Brussels. 1,052 development targets lie on/after archive floor; 29 predate it.
- OddsRelay complete: 525 target plan, 209 mapped /316 unmapped; 474 discovery requests, 504 target links; 5,412 quotes saved, 902 complete bookmaker triplets; 5,400 tokens spent and 44,600 remaining. Its archive start 2026-11-16 misses development.

## G4 / G6 latest production gates

- G4 #399 / run `53026437382`: PASS; 5,280 fresh valid quote rows; 11 scheduled GLOBAL fixtures in seven-day horizon; 67 bookmakers; 333 complete 1X2 triplets; 59 stale rows rejected. Operational availability only, not profitability.
- G6 #331 / run `53026437329`: `G6_BLOCKED`; zero official GLOBAL coupons, zero verified dual-source results, zero settlements in last 24h.

## Olivier offer — corrected current opening/closing archive

- Product: [Asia & Africa Football Opening & Closing Odds](https://sportsdataolivier.gumroad.com/l/gxvqou), currently **USD 199**.
- 17,689 matches in seven leagues through 2026-11-30; 832,079 opening/closing prices; five named bookmakers (Bet365, Pinnacle, Unibet, Betfair Sportsbook, Betsson); 142 columns; one row per match. Each opening/closing price has a UTC recorded time.
- The standard download contains opening and closing snapshots only, **not every intermediate price movement**. Full pre-match tick history and live odds are available on request and are separate custom data.
- Public sample: 20 matches in the same 142-column format. The resolved CSV uses canonical ISO UTC timestamps; the HTML blob preview visually inserts spaces around T/Z; the parser accepts both.
- Date/competition overlap: up to 104 Botola Pro +38 Algeria = **142 potential development targets (13.1% of 1,081)** through Nov 30. Botola 2 (111 targets) is not covered. The 142 is not exact fixture/price coverage.
- Book coverage varies by date: Bet365 whole period; Pinnacle from Sep 2018 with Aug 22–Dec 7, 2023 gap; Unibet from Apr 2017; Betsson from Jul 2022; Betfair from Nov 2023 with Oct 22, 2024–Sep 15, 2025 gap. From late Jun to Aug 23, 2026, only Bet365 has prices; 218 matches have no odds.
- Separate All-in-One is USD 1,490 / 90 competitions; separate World Football Master is USD 199 and lacks named-book per-price UTC provenance. Neither is the $199 seven-league file.
- The app accepts up to 50 CSV files, each <=4 MB and <=5,000 rows. No product purchase, sample request, vendor contact or quote import has occurred.
## Stage 3 engineering percentage

**70.83% exact (71% rounded); 4.17 percentage points remain to 75%.**

| Workstream | Verified readiness |
|---|---:|
| Archive history / D1 optimization | 100% |
| OddsPapi discovery/importer/scheduler readiness | 90% |
| G3 diagnostics/reporting | 100% |
| Model fit/tuning | 35% |
| G4 fresh prematch odds | 100% |
| G6 coupon/settlement evidence | 0% |

Equal-weight mean: (100 + 90 + 100 + 35 + 100 + 0) / 6 = 70.83%.

No percentage increase for UI/parser work alone: no development market quotes were imported and no model improvement was validated. G3 and G6 business acceptance remain blocked; the GLOBAL generator remains disabled.

## Next critical sequence

1. At OddsPapi reset on 2027-01-01 01:00 Brussels, validate the actual free-plan/access contract and scheduler run. First five-minute history slot should be 01:02 Brussels if all guards pass.
2. Require at least 30 distinct development fixtures with complete timestamp-valid market quotes before market-aware tuning.
3. Tune only on development; validation and holdout remain evaluation-only. Do not weaken market Brier/log-loss/ECE tolerances.
4. G4 candidate still requires exact fresh quote and EV >= +3%.
5. G6 needs a genuine official GLOBAL coupon, independently verified dual-source results, and exactly-once settlement. Do not fabricate coupon, match result, or ledger evidence.
