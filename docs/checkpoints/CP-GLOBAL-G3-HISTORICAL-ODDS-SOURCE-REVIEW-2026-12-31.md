# GLOBAL G3 — historical odds source review — 2026-12-31

## Purpose

Record a current public-documentation review of possible timestamped historical 1X2 sources for the blocked GLOBAL G3 chronological market benchmark. This is source research only. No account was created, no token was requested or stored, no vendor was contacted, no plan was purchased, and no quote data was imported.

## Current G3 evidence gap

The previous owner-scoped G3 report (run 52853851299) found 52 validation and 117 untouched-holdout matches with quote coverage, but zero development matches with quotes. The resulting market comparisons show that the model is materially worse than the market consensus on Brier and log-loss in both validation and untouched holdout. More samples alone do not repair that model-quality gap; exact development-period market history is needed before considering any training/model-market blend. Validation and holdout must remain untouched for tuning.

The historical OddsRelay importer report recorded 525 archive targets, 209 mapped sport keys and 316 unmapped. The reported 5,412 quote rows / 902 importer triplets are not themselves a proof of 30/30 samples in each G3 split.

## Candidate 1 — Olivier Sports Data global timestamped odds archive

Official dataset card: https://huggingface.co/datasets/oliviersportsdata/World-Football-Timestamped-Odds-Pinnacle-Match-Stats

Current public dataset documentation states:
- 201,825 football matches across 90 competitions on five continents, dated August 2016 through 30 November 2026.
- 72 domestic leagues and 18 international competitions.
- 9,337,764 timestamped prices; UTC price times in the table.
- 1X2, totals and Asian handicap. Bookmakers: Bet365 for the full advertised period; Pinnacle from September 2018; Unibet from April 2017; Betsson from July 2022; Betfair Sportsbook from November 2023.
- The public sample contains 20 matches. The provider offers a free custom sample of up to 25 matches selected from an owner's list. Larger or multi-season extracts are paid.
- Full-file license is "single-commercial-user"; model, prediction and commercial product use is permitted, but raw-file redistribution/resale is not.

Important limitations:
- The 90-competition archive's documented Asia/Africa subset is seven leagues; do not assume it covers every current GLOBAL target league.
- Some competitions/bookmakers have known coverage gaps. 2,929 matches have no odds; only a bookmaker-specific row-level availability audit can confirm fixture coverage.
- The provider's statement of archive size is not evidence that the owner's 525 target fixtures, nor the missing development sample, exist in the file.

Decision: **Best current candidate for an owner-specific coverage feasibility check**, not approved for import yet. First request the free 25-match custom extract using exact fixture IDs / kickoff / ordered teams sampled across development, validation and holdout. Confirm whether the selected 25 include a meaningful share of the 316 unmapped fixtures and whether price timestamps meet the G3 evidence contract. Separately obtain an explicit price/terms confirmation for an extract large enough to fill at least 30 distinct development fixtures and retain 30+ validation / 30+ holdout evidence. Do not copy raw files into a distributable/public artifact.

### What the free public sample actually validates

- The Hugging Face sample repository is **20 matches**, not the complete archive. Its documented sample rows include two Algeria fixtures and two Morocco Botola Pro fixtures, so it proves that those competitions are present in the seller's working files, but it does not prove our particular G3 targets are present.
- The sample README documents AsiaAfrica_Matches, AsiaAfrica_Opening_Closing_Odds, AsiaAfrica_Coverage, odds_timestamped, and bookmaker_snapshots. The custom data tables join on Match_ID; price-update rows contain bookmaker, market, phase, UTC timestamp, 1X2 prices and suspension state.
- The source README defines pre-match as no score and a quote timestamp before the scheduled kickoff anchor. Closing is the last valid pre-match quote; stale or contradictory quotes are left empty, not imputed. This is compatible with G3's timestamp requirements **only after row-level validation**.
- AsiaAfrica_Coverage.csv documents book-specific closing-price coverage by league/season (78 rows in the public sample README, through 2026-09-30). It must be used to prioritize seasons/books, not interpreted as evidence that each G3 target match has a usable quote.
- The public sample is free to explore/evaluate and must not be resold or redistributed. The custom-file README states that custom files carry a single-user commercial licence.
- The vendor's separate 90-competition All-in-One product is advertised at USD 1,490. That is **not** a confirmed price for the seven-league Asia/Africa file or a target-specific custom extract; the latter needs a written quote after coverage is checked.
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

## ## Candidate 1 follow-up — exact overlap with current G3 development (#115)

The latest G3 #115 artifact exposes the development competition distribution. The current dedicated Asia & Africa opening/closing product page covers seven top flights, including Morocco Botola Pro and Algeria Ligue Professionnelle 1, through 2026-11-30.

| G3 development competition | Targets | Vendor pack listing | Kickoff dates on/before 2026-11-30 |
|---|---:|---|---:|
| Morocco — Botola Pro | 122 | Listed | 104 |
| Algeria — Ligue 1 | 46 | Listed | 38 |
| Morocco — Botola 2 | 111 | Not listed | 0 confirmed |

- **Current dedicated Asia/Africa opening/closing product — USD 199:** 17,689 matches across seven leagues through Nov 30, 2026. One row per match; opening and closing FT 1X2 prices with UTC price times for Pinnacle, Bet365, Unibet, Betfair Sportsbook and Betsson. Maximum date-eligible overlap is 142 development candidates (104 Botola Pro +38 Algeria, 13.1% of development). This is only an upper bound, not verified match or quote coverage.
- The page records 218 matches with no odds. Bookmaker coverage varies: Bet365 has the broadest advertised period; Pinnacle has a documented gap Aug 22–Dec 7, 2023; Betfair has a gap Oct 22, 2024–Sep 15, 2025; from late June to Aug 23, 2026 only Bet365 has prices. A row-level target/book audit is mandatory.
- The separate **$1,490 All-in-One** is a distinct 90-competition file. It is not required to test the current two competition overlaps.
- The $199 product has opening/closing odds only. The seller says custom pre-match timestamped every-price-move data and live odds are available on request; these are not included in the standard $199 file.
- The free public sample has 20 matches in the same 142-column opening/closing format. A free custom sample of up to 25 owner-listed matches is also available, but cannot alone prove 30+ development fixture quote coverage.
- The README for custom data documents Match_ID-linked tables and fields for bookmaker, market, Phase, Timestamp_UTC, 1X2 prices and suspension. The $199 on-sale file's open/close times are UTC; closing is the last valid pre-match quote. This can support the market benchmark only after exact fixture matching and row-level checks.
- Required audit: exact country + competition + home/away order + kickoff UTC; one-to-one match identity; per-bookmaker complete 1X2 triplets; price timestamps strictly before kickoff; no duplicate or ambiguous fixture links; preserve source Match_ID and licence provenance.
- No vendor contact or data transfer has occurred. Owner fixture identities are not disclosed externally without approval; no product or custom extract has been purchased.

## Candidate 4 — World Football Master (closing odds only)

The seller also lists a USD 199 World Football Master with 564,786 match rows across 139 competitions and 75 countries, March 1998 to April 27, 2026. The public listing describes historical 1X2 closing odds and final scores, but does not establish per-price UTC timestamps in the same way as the timestamped opening/closing archive. Therefore it is **not admitted as G3 evidence** unless a sample/data dictionary proves a source timestamp strictly before each kickoff and the exact fixture can be uniquely identified.

