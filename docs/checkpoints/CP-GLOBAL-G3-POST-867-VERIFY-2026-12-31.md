# MONEYBALL GLOBAL — Stage 3 checkpoint after PR #866/#867

Date: 2026-12-31
Latest main SHA: `0af477dfed69b832ae3c80197476e1af0df99475`

## Delivered and production verified

- PR #866: Vigarchive Africa timestamped 1X2 source adapter, parser tests, strict match-ID consistency checks and Android multi-file import UI. PR CI #4805 SUCCESS; main CI #4806 SUCCESS; Cloudflare deploy #2113 SUCCESS.
- PR #867: oldest-first batching, ensuring development data is imported before later validation/holdout if a batch import stops early. PR CI #4807 SUCCESS; main CI #4808 SUCCESS; Cloudflare deploy #2114 SUCCESS.
- Current production re-audits were generated on the latest deployed SHA.
- Import is manual and owner-authenticated. No archive was purchased, no data was fetched from the vendor, no owner fixture IDs were disclosed, and no quote rows were imported.

## Vigarchive Africa source and adapter

- Official product: https://vigarchive.com/datasets/football-odds-africa/ — USD 139 one-time snapshot; 44,741 matches across 57 competitions /18 countries and regions; July 2007–November 2026; 20,338,643 rows; 295 MB.
- 1X2 history: 1,396,054 price updates from Pinnacle, Singbet/Crown, SBOBET and Bet365, with UTC timestamps to the minute. The listed target competitions contain 3,438 Botola Pro 1 matches and 3,714 Algerian Ligue Professionnelle 1 matches.
- Public free Kaggle sample: Egypt 2025/26, 322 matches and 18,488 odds_1x2 rows. Inspected sample had 18,487 pre-kickoff rows, zero post-kickoff, one incomplete/invalid, zero orphan IDs, zero sequence gaps/time inversions. It validates schema only, not Morocco/Algeria quote coverage.
- Adapter reads locally supplied matches.csv.gz/CSV and odds_1x2 CSV chunks, filters one bookmaker per import, joins by exact source match_id, preserves source kickoff/quote_time/sequence, and selects only the most recent complete 1X2 row with `quote_time_utc < kickoff_utc`. It never merges prices across bookmakers or uses post-kickoff updates.
- Target scope is Morocco Botola Pro 1 and Algeria Ligue Professionnelle 1, normalized to G3's Botola Pro and Ligue 1. Import window is 2024-01-01 through 2026-11-30. Source match-ID conflicts are rejected across kickoff, competition ID, country, competition, season and ordered teams.
- Prepared CSV batches are bounded to 4,500 rows for the existing authenticated manual importer. Android UI supports local gzip/CSV metadata file and up to 50 odds chunks, one bookmaker at a time. No ZIP auto-download or seller contact occurs.
- The existing importer still checks exact owner fixture identity and current source quote-age rule. No G3 market threshold, EV minimum or settlement rule has been weakened.
- Seller licence is single-user/internal research and modelling; raw redistribution/resale is prohibited. Purchase is not authorized by this work.

## Latest G3 #125 — report complete, acceptance BLOCKED

- Run `53048572012`; generated `2026-12-31T22:28:58.405Z`; report COMPLETE, diagnostic-only, provider requests 0; business gate `BLOCKED_MODEL_OR_SAMPLE`.
- 3,259 source rows fetched without truncation; shared archive history 1,225 rows COMPLETE; 1,803 G3 targets.
- Chronological split: development 1,081, validation 361, untouched holdout 361. Forecasts evaluated: 364 /304 /317.
- Owner market quote rows: 3,114 across 191 fixtures; **zero development targets have market quotes**. Market comparison fixtures 169 total: 52 validation /117 holdout; 995 complete bookmaker triplets.
- ODDS archive diagnostic: 848 match rows; five same-scope ordered team-pair candidates; three rejected due kickoff mismatch; two unique links, zero ambiguous. This has not added development market evidence.
- Validation same-sample model vs market: Brier 0.597337 vs 0.583911 (gap +0.013426; permitted +0.01); log-loss 1.004424 vs 0.986851 (gap +0.017573; permitted +0.02). Untouched holdout: Brier 0.626744 vs 0.589412 (gap +0.037333; permitted +0.01); log-loss 1.040591 vs 0.984795 (gap +0.055796; permitted +0.02). Holdout misses both main tolerances.
- Market blend shadow has zero development quote sample and no selected market weight. No model challenger promoted; validation and holdout remain evaluation-only.

## Exact source-target overlap correction

- G3's 122 Botola Pro and 46 Algeria targets are totals across all chronological partitions, not all development. Total date-eligible Botola/Algeria target count by 2026-11-30 is 142 (104+38). The development split ends 2026-10-27, so the monthly breakdown permits at most 88 Botola Pro +25 Algeria = **113 possible development targets**; exact target dates are needed for the real count.

## OddsPapi and OddsRelay

- OddsPapi history floor 2026-01-01; 1,774 eligible targets; 36 nine-day discovery windows + one market-catalogue request = **37/80** protected quota-metered requests. Importer status `not_started`, zero windows queried, zero historical requests, zero triplets, zero saved quotes. Scheduler deferred until `2027-01-01T00:00:00Z` (01:00 Europe/Brussels). 1,052/1,081 development targets fall on/after the history floor; 29 predate it.
- OddsRelay complete: 525 target plan, 209 mapped /316 unmapped; 474 discovery requests, 504 target links; 5,412 quotes saved, 902 complete bookmaker triplets; 5,400 tokens spent, 44,600 remaining. Its archive start 2026-11-16 misses all 1,081 development fixtures.
- API-Football `/odds` historical window is seven days; `/odds/live` is not a historical archive, so this cannot reconstruct 2024–2026 development markets.

## Latest production G4/G6

- G4 #402 / run `53048572044`: PASS; 5,182 fresh valid quote rows, 9 scheduled GLOBAL fixtures in the seven-day horizon, 67 bookmakers, 325 complete fixture/provider/bookmaker 1X2 triplets. G4 is availability only; every live candidate still requires its exact fresh quote and EV >= +3%.
- G6 #334 / run `53048572032`: `G6_BLOCKED`; zero official GLOBAL coupons, zero verified dual-source results, zero settlements in last 24 hours. Zero finance mismatches with no real settlement rows is not a pass.

## Stage 3 engineering readiness

**71.67% exact (72% rounded); 5.33 percentage points remain to 77%.**

| Equal-weight workstream | Verified readiness |
|---|---:|
| Archive history / D1 optimization | 100% |
| Historical market-data source/import integration | 95% |
| G3 diagnostics/reporting | 100% |
| Model fit/tuning | 35% |
| G4 fresh prematch odds | 100% |
| G6 coupon/settlement evidence | 0% |

`(100 + 95 + 100 + 35 + 100 + 0) / 6 = 71.67%`.

The historical-source workstream rose from 90% to 95% because an alternative source adapter is now merged, deployed, tested against the public schema and ordered development-first. The remaining 5% is actual licensed archive acquisition, exact Botola/Algeria fixture/bookmaker coverage measurement, and verified ingestion of at least 30 distinct development fixtures. No missing quote is counted as present.

G3 and G6 business acceptance remain BLOCKED; the GLOBAL automatic coupon generator stays disabled. No market tolerance or EV threshold was weakened.

## Remaining work to 77%

1. Owner must provide a legally obtained Vigarchive archive or explicitly approve a purchase; no automatic purchase or vendor contact is permitted.
2. Before inserting rows, measure exact Botola/Algeria fixture IDs, bookmaker-specific complete triplets and quote timestamps. Require at least 30 distinct development fixtures with complete timestamp-valid market evidence.
3. Import development-first; tune only on development, with validation and untouched holdout evaluation-only. Do not promote any challenger unless unchanged Brier/log-loss/ECE acceptance rules pass on both partitions against baseline and market.
4. OddsPapi scheduler should resume after the 2027-01-01 01:00 Brussels reset only if its account/secret/quota checks succeed; verify exact fixture mapping and timestamp before accepting quotes.
5. G6 requires a real official GLOBAL coupon lifecycle, independently verified dual-source results and exactly-once stake/return/refund accounting. Do not fabricate coupons, scores or ledger rows.
