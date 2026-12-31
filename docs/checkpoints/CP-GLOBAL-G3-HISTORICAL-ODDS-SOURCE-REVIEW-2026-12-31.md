# GLOBAL G3 — historical odds source review — 2026-12-31

## Purpose

Record a current public-documentation review of possible timestamped historical 1X2 sources for the blocked GLOBAL G3 chronological market benchmark. This is source research only. No account was created, no token was requested or stored, no vendor was contacted, no plan was purchased, and no quote data was imported.

## Current G3 evidence gap

The previous owner-scoped G3 report (run 52853851299) found 52 validation and 117 untouched-holdout matches with quote coverage, but zero development matches with quotes. The resulting market comparisons show that the model is materially worse than the market consensus on Brier and log-loss in both validation and untouched holdout. More samples alone do not repair that model-quality gap; exact development-period market history is needed before considering any training/model-market blend. Validation and holdout must remain untouched for tuning.

The historical OddsRelay importer report recorded 525 archive targets, 209 mapped sport keys and 316 unmapped. The reported 5,412 quote rows / 902 importer triplets are not themselves a proof of 30/30 samples in each G3 split.

## Candidate 0 — Vigarchive Africa full 1X2 timestamped change history

Official product: https://vigarchive.com/datasets/football-odds-africa/  
Free schema/sample: https://www.kaggle.com/datasets/archangel0x01/football-odds-africa-sample

### Public product facts

- USD139 one-time snapshot,44,741 matches across57 competitions/18 countries and regions,July2007–November2026;20,338,643 rows,295MB. Delivered CSV and Parquet: `matches.csv.gz`, 18 partition files each for `odds_1x2`, `odds_handicap`, `odds_totals`, README/dictionary/coverage.
- 1X2 price change history: **1,396,054 updates**. Four named 1X2 books: Pinnacle, Singbet (Crown), SBOBET and Bet365. Match result price history begins December2015. Quote timestamps are UTC ISO8601 to the minute.
- `matches` schema joins by `match_id`, including competition/country/season/round/kickoff_utc/home_team/away_team. `odds_1x2` schema is `match_id,bookmaker,sequence,quote_time_utc,home_odds,draw_odds,away_odds`; sequence starts at0 per match/book.
- Vendor coverage counts: Algeria Ligue Professionnelle 1 —3,714 matches; Morocco Botola Pro 1 —3,438 matches. Other covered competition names are not substituted for these target leagues.
- Standard licence is one person, internal research/analytics/model use, no resale/sharing raw files; source credit is required in published results. Crypto payment is final/no refund. Verify exact order terms before any purchase. No purchase authorized, vendor contact or target fixture disclosure performed.

### Free sample verification

- Kaggle sample is Egyptian Premier League 2025/26,322 matches, not the target Botola/Algeria leagues. It is the same table schema and has MIT license at Kaggle.
- Raw sample `matches.csv` has 322 unique matches. `odds_1x2.csv` has18,488 rows,153 unique matches,four books. Offline checks:18,487 rows have quote_time_utc strictly before kickoff;0 post-kickoff;1 incomplete/invalid row;0 orphan match IDs;0 sequence gaps;0 sequence/time inversions.
- Actual sample row for match_id1746766 (Wadi Degla SC–Pyramids FC;2025-08-08T15:00Z) gives last pre-kickoff Pinnacle sequence27 at14:38Z: 7.10/3.23/1.66; Bet365 sequence15 at14:45Z: 6.00/3.30/1.61; SBOBET sequence16 at14:49Z:5.00/3.36/1.60; Singbet sequence16 at14:39Z:5.50/3.35/1.66.
- Sample validates the parser/schema, not the exact availability of target Botola/Algeria matches. Full paid archive has no public sample for these competitions; exact fixture/bookmaker coverage must be measured only after an authorized file is supplied.

### G3 adapter — merged and deployed (PR #866 and #867)

- PR #866 merged `src/lib/vigarchive-odds-import.ts`, its tests and the Android import UI. PR CI #4805, main CI #4806 and deploy #2113 passed.
- PR #867 sorts selected source matches oldest-first. This ensures development-period fixtures are prepared/imported before later validation and untouched holdout if a multi-file manual import is interrupted. PR CI #4807, main CI #4808 and deploy #2114 passed.
- PR #868 updates project state and the final G3/G4/G6 checkpoint. PR CI #4809, main CI #4810 and deploy #2115 passed.
- Adapter reads locally supplied `matches.csv.gz`/CSV and odds_1x2 partitions, filters one of four selected books (Pinnacle, Bet365, SBOBET, Singbet), joins by exact source `match_id`, and preserves UTC kickoff/quote time/sequence and complete decimal 1X2. It selects the final valid price strictly before kickoff; post-kickoff rows are excluded.
- Strict duplicate-ID conflict checks include kickoff, competition ID, country, competition, season and ordered team names. Import window is 2024-01-01 through 2026-11-30 and source scope is Morocco Botola Pro 1 / Algeria Ligue Professionnelle 1, canonicalized for the existing G3 importer.
- The public sample only covers Egypt 2025/26, so the schema test is not a coverage proof for target leagues. The paid archive is still not acquired; no quote data is written until the owner locally provides files and invokes the authenticated import.
- No vendor contact, purchase or owner-fixture disclosure has occurred. Existing 14-day quote-age and exact owner-fixture checks remain unchanged; no threshold is weakened.

### Latest production re-audit after deployment

- G3 #125 / run `53048572012`: report COMPLETE, business gate `BLOCKED_MODEL_OR_SAMPLE`; 1,803 targets / development 1,081 / validation361 / holdout361; 3,114 linked market quote rows /191 fixtures; **zero development targets with market quotes**. Market sample remains52 validation +117 untouched holdout;995 complete triplets.
- G4 #402 / run `53048572044`: PASS; 5,182 fresh quotes, 9 upcoming fixtures, 67 bookmakers,325 complete 1X2 triplets.
- G6 #334 / run `53048572032`: BLOCKED; no official GLOBAL coupons, dual-source results or settlements in the last24h.
- OddsPapi remains deferred until `2027-01-01T00:00:00Z`, with 37 required quota-metered requests inside the protected80-request reserve; zero requests/quotes have run so far.

### Corrected development-period coverage upper bound

- The 122 Botola Pro +46 Algeria counts are across all G3 partitions. Through the 2026-11-30 source end date, 142 total target fixtures are date-eligible (104+38). However, development's last kickoff is 2026-10-27. The monthly roll-up gives at most88 Botola Pro +25 Algeria = **113 possible development candidates**; exact owner target dates are required for an exact count. This is not match/quote coverage.
- Botola 2 (111 targets) is not covered by this seven-league source.

### Updated engineering readiness after source adapter deployment

**71.67% exact (72% rounded)**. Equal-weight workstreams: archive/D1 100%, historical source/import integration 95%, G3 diagnostics100%, model fit/tuning35%, G4 100%, G6 0%. Mean: `(100 + 95 + 100 + 35 + 100 + 0) / 6 = 71.67%`. The increase from 70.83% reflects code integration, strict source-match validation, Android import flow and development-first batching; it does not claim that any Vigarchive odds have been acquired or imported. 5.33 pp remain to 77%.

## Candidate 1 — Olivier Sports Data Asia & Africa opening/closing odds

Product page: https://sportsdataolivier.gumroad.com/l/gxvqou  
Free sample / schema: https://huggingface.co/datasets/oliviersportsdata/Asia-Africa-Football-Timestamped-Odds-Pinnacle-Match-Stats

The current live listing is **USD 199** (checked 2026-12-31). It describes:
- 17,689 matches across seven top flights: Japan J1, South Korea K League 1, China Super League, Saudi Pro League, Morocco Botola Pro, Algeria Ligue Professionnelle 1 and Tunisia Ligue 1.
- Coverage from August 2016 through **November 30, 2026**.
- **832,079 prices**: opening and closing prices from five named bookmakers (Pinnacle, Bet365, Unibet, Betfair Sportsbook and Betsson), one row per match, 142 columns.
- Every opening/closing price has its own recorded UTC time; decimal odds for FT 1X2, Over/Under and Asian handicap, plus Bet365 first-half markets.
- The free public sample has 20 matches in the same 142-column layout.
- This standard $199 file is **not** a tick-by-tick pre-match or in-play archive. The seller states that every-price-move pre-match history and live odds are available on request as separate custom data.

### Exact date-eligible overlap with G3 development

The latest G3 target distribution contains 122 Botola Pro, 111 Botola 2 and 46 Algeria Ligue 1 development fixtures. The seven-league file lists Botola Pro and Algeria Ligue Professionnelle 1, **not Botola 2**.

| G3 development competition | Targets | Vendor file coverage | Kickoff dates on/before 2026-11-30 |
|---|---:|---|---:|
| Morocco — Botola Pro | 122 | Listed | 104 |
| Algeria — Ligue 1 | 46 | Listed | 38 |
| Morocco — Botola 2 | 111 | Not listed | 0 confirmed |

At most **142 development targets (13.1% of 1,081)** are therefore date/competition-eligible. This is an upper bound only; it does not prove that the exact match exists in the archive or that a chosen bookmaker has a complete 1/X/2 closing board.

### Bookmaker gaps and import requirements

- Bet365: listed for the whole period; Pinnacle from Sep 27, 2018; Unibet from Apr 15, 2017; Betsson from Jul 3, 2022; Betfair from Nov 3, 2023.
- Known gaps: Pinnacle Aug 22–Dec 7, 2023; Betfair Oct 22, 2024–Sep 15, 2025. From late June to Aug 23, 2026, only Bet365 has prices. The listing reports 218 matches with no odds at all.
- Import must use one bookmaker's own Close 1/X/2 and corresponding Close_Time; never mix books to manufacture a complete triplet. Keep Match_ID, Kickoff_UTC, country, competition and ordered teams. Every price time must be strictly pre-kickoff.
- The resolved CSV uses canonical ISO UTC timestamps such as 2020-10-18T11:34:47Z; the HTML blob preview visually inserts spaces around T/Z. The importer accepts both representations and tests the exact public Pinnacle row.
- The app accepts up to 50 CSV chunks per batch, each <=4 MB and <=5,000 rows; the user must manually split the owner-provided CSV if needed. The importer does not accept a ZIP directly.
- No vendor contact, purchase, sample request, fixture-list disclosure or quote import has occurred. The 20-match sample can validate parser/schema only; it cannot meet the 30-distinct-development-fixture acceptance minimum.

Decision: **Best available currently listed partial historical source, not yet acquired or imported.** First validate a legally obtained sample and exact fixture/book coverage; then request written coverage/licence/pricing if a larger target-specific extract is needed.
## Candidate 2 — OddsPapi historical odds endpoint

Official docs:
- FAQ: https://oddspapi.io/en/faq
- Historical endpoint: https://oddspapi.io/en/docs/get-historical-odds

The current FAQ states the `/v4/historical-odds` endpoint is available on every plan, including free, and its calls do not consume the regular request quota. The current published free plan is 250 calls/month, no credit card. The endpoint requires a provider `fixtureId` and up to three bookmaker slugs. The response exposes immutable historical quote fields including `createdAt`, `price` and `active`.

This is a plausible low-cost route for exact mapped fixtures, but the live response still needs to demonstrate:
- exact fixture identity with owner target (same match, country, competition, home/away order and kickoff);
- complete 1/X/2 outcomes for a named bookmaker;
- source creation time before kickoff and valid market status;
- sufficient historical depth and endpoint coverage for the target competitions;
- applicable licence and commercial-use permission.

Decision: **Best next technical endpoint to test if a configured owner-controlled key and actual fixture IDs remain available.** The previous account quota exhaustion noted in earlier checkpoints must not be bypassed; re-check current account status and the provider's rules first. Do not assume the FAQ guarantee proves that every league/fixture has a complete historical board.

## Candidate 3 — TotalCorner historical odds API

Official docs:
- API: https://www.totalcorner.com/page/api
- Historical odds guide: https://www.totalcorner.com/page/historical-football-odds-api

Current docs advertise a 30-request free trial valid for 24 hours, no credit card; a 1,700+ league archive dating to 2014 with more than 2.5M matches; 1X2 opening/closing and movement history across Bet365 and 20+ bookmakers; per-price time values and an exact match-ID history endpoint. The 30-request trial is suited to a parser/coverage smoke test, not to proving the full 30 validation + 30 holdout fixture gate by itself. Public docs ask users wanting personal or business data use to contact the provider.

Decision: **Good independent comparison / parser smoke test**, but not enough free calls to prove the complete G3 sample. Commercial use and full historical depth need written confirmation.

## Rejected shortcuts / evidence safeguards

- No current odds, kickoff time, file modification time, or capture time may be substituted for an actual source quote timestamp.
- No exact fixture may be inferred from team-name similarity alone. Require country, competition, ordered teams, kickoff tolerance, and unique provider/target identity.
- One hundred bookmaker triplets for one match do not count as one hundred independent match samples. G3 counts distinct fixtures in each chronological split.
- Do not use any validation or untouched holdout observation to tune model parameters or the market blend.
- A free sample smaller than 30 matches cannot by itself pass 30/30 validation and 30/30 holdout.
- Do not purchase a dataset, subscription, or trial on the owner's behalf without explicit authorization.
- Do not change G3 tolerances, sample minima, EV >= +3%, G4 requirements, G6 settlement requirements, or the coupon writer gate.

## Next verifiable steps

1. After PR #818 passes CI and merges, read a new G3 audit on the current main head; old report 52853851299 predates Stage 2.
2. Check if the already-configured OddsPapi account has lawful remaining access to the unmetered historical endpoint, without bypassing any quota/cooldown or exposing its key. If not, ask the owner to provision the provider's permitted access through the app's secure secret mechanism.
3. For the most promising global archive, request an exact free 25-match custom extract from Olivier Sports Data with fixtures spread across chronological splits; perform exact-ID and timestamp coverage audit only.
4. Import only after licensing, source attribution, row schema, immutability and exact fixture coverage are verified.
5. Re-run chronological G3 and require both model-vs-baseline and model-vs-market tolerances on validation and untouched holdout. Keep GLOBAL coupon generation disabled until G3, G4 and G6 independently PASS.

## Status

No source has been newly connected or imported by this review. G3 acceptance remains BLOCKED; G4 has a fresh operational PASS; G6 remains BLOCKED because no genuine official coupon lifecycle exists. No project completion percentage is changed.

## ## Product comparison against the other Olivier football archives

The seller also has a broader **All-in-One Opening & Closing** archive at **USD 1,490**, covering 201,825 matches in 90 competitions through 2026-11-30. It carries named opening/closing prices with UTC times. Across the two G3 development competitions above, this longer horizon yields at most 104 Botola Pro +38 Algeria = **142 date-eligible candidates (13.1%)**. It is the same $199 seven-league opening/closing product described above; no quote coverage of those 142 exact target fixtures is verified.

The separate **World Football Master** is USD 199, 564,786 matches in 139 competitions and 75 countries, March 1998–April 27, 2026. Its 1X2 prices are source-average closing values from OddsPortal, not a named bookmaker board, and the product description does not establish per-price UTC timestamps. It is not accepted as G3 historical market evidence.

## Candidate 4 — World Football Master (closing odds only)

The seller also lists a USD 199 World Football Master with 564,786 match rows across 139 competitions and 75 countries, March 1998 to April 27, 2026. The public listing describes historical 1X2 closing odds and final scores, but does not establish per-price UTC timestamps in the same way as the timestamped opening/closing archive. Therefore it is **not admitted as G3 evidence** unless a sample/data dictionary proves a source timestamp strictly before each kickoff and the exact fixture can be uniquely identified.

