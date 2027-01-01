## Current verified status — PR #904 merged; production SHA still to confirm (2027-01-01)

- Latest EUROPA application-code merge: PR #904, merge commit `6b174b37e89ea504784314d02322f7decb0515b7`; https://github.com/damianwalus3-jpg/moneyball-global/pull/904.
- EUROPA now compares confirmed quote observations across all supported named bookmakers without Bwin preference: provider poll timestamp, capture timestamp, price timestamp, then a stable ID tie-break. Existing quote validity and EV +3% gates remain in force; no odds are fabricated and older high-EV quotes cannot displace the newest quote.
- PR CI run `53202331606` / job `164752120885`: SUCCESS; all 61 steps passed (tests, TypeScript, build, Cron validation, Wrangler dry-run).
- Cloudflare PR preview deployment `817c8b6c-6122-4370-ba1f-889aba53bf3e`: SUCCESS. Preview deployment is not proof of production deployment.
- Production health endpoint responded with `ok=true`, `schema_ready=true`; all four D1 databases report 37/37 migrations and no missing tables. The European public-results archive reports 68/68 leagues and 36,087 results; OpenFootball archive reports 147/147 complete league-seasons and 30,410 imports. Coupon finance health showed 5/5 reconciled returns and zero mismatches.
- **Production version caveat:** the health endpoint does not expose the active Worker commit/version. No post-merge deploy workflow run or production deployment associated with merge SHA `6b174b3...` was confirmed in this check. Do not mark the exact PR #904 production deployment as verified until Cloudflare's active production version is matched to this merge commit. The Vercel failure is only a free-tier daily deployment cap, not a Cloudflare CI failure.
- **Pending authenticated acceptance:** one manual EUROPA scan from the user's signed-in Android browser, followed by fixture coverage / quote provenance / coupon D1 read-back checks. The browser-local API-Football key and user session are not available to CI.
- No whole-product completion score is recalculated. The separately recorded 71.67% is GLOBAL Stage 3 engineering readiness only, not total Moneyball completion.

Detailed checkpoint: `docs/checkpoints/CP-EUROPA-PR904-NEUTRAL-BOOKMAKER-2027-01-01.md`.

---

## Current verified release — PR #903, EUROPA latest confirmed odds and fixture coverage (2027-01-01)

- Latest main merge commit: `35bf6e4bfe4eadf5e980af2f1768adf70e9109a5`; PR #903 merged: https://github.com/damianwalus3-jpg/moneyball-global/pull/903.
- EUROPA now selects the most recently captured valid, confirmed pre-kickoff quote across providers for the exact fixture/market/selection. It no longer lets an older Bwin price or an older higher-EV price displace a newer valid observation. Existing source/timestamp/mapping/suspension checks and all downstream probability/odds/EV gates remain intact.
- EUROPA individual fixture-odds probe candidate cap raised 30 → 100. Real API-Football quota, per-minute headroom, pacing, page budget and reserve still limit actual provider calls; no synthetic odds are ever created. GLOBAL limits and G3/G4/G6 model policy are unchanged.
- Exact PR CI #903 / run `53200853925`: SUCCESS (tests, TypeScript, build, Cron validation, Wrangler dry-run). Post-merge main CI #53201097227: SUCCESS.
- Cloudflare Workers production build check: SUCCESS, build ID `87a83383-a768-49b7-bfba-b900297fbe5c`. Production deploy run `53201097282`: SUCCESS at 21:19:59 UTC. G4 read-only production audit run `53201097263`: SUCCESS.
- Live post-deploy health: `ok=true`, `schema_ready=true`, all four D1 databases ready at 37/37 migrations, no missing tables. European results archive: 68/68 leagues, 36,087 results from 2024-01-01. No schema migration was needed.
- **Pending authenticated acceptance:** user must run one manual EUROPA scan from the authenticated Android browser. CI/deploy do not have the user's local API-Football key/session. Confirm ODDS mirror, fixtures, odds-page coverage, per-fixture probe counters, exact quote provenance and coupon D1 read-back before claiming full end-to-end acceptance.
- Whole-product completion is not calculated. The separately recorded 71.67% is only the GLOBAL Stage 3 engineering-readiness score, not the total Moneyball app percentage.

Detailed checkpoint: `docs/checkpoints/CP-EUROPA-LATEST-ODDS-AND-FIXTURE-COVERAGE-2027-01-01.md`.

---

## Current verified release — PR #899, EUROPA/ODDS mirror owner FK repair (2027-01-01)

- Latest main merge commit: `fa64b292dbbf8bf4287139fd8a70d7b53483adbf`; PR #899 merged: https://github.com/damianwalus3-jpg/moneyball-global/pull/899.
- User-facing defect traced to the shared scan stage `EUROPE_MIRROR_SCAN_MATCHES_TO_ODDS`: main-D1 fixtures were saved, then copied to the separate ODDS shard, whose `matches.owner_id` has an FK to that shard's own `app_users` row. The former mirror did not ensure the owner dependency and hid every native D1 error behind one generic Polish message. The screenshot's historical Cloudflare ray did not expose the original exception, so this is a source-level defect found in the failing path rather than a retroactive proof of the exact native error.
- The common helper now validates the match batch, ensures/copies the authenticated owner from main D1 into ODDS idempotently, verifies the FK target, caches verified owner IDs per Worker isolate, uses smaller idempotent batches, retries only a classified D1 overload, and preserves a redacted native batch diagnostic. All mirror call sites were updated (EUROPA/GLOBAL manual scan, historical CSV/OddsPapi/API-Football/OddsRelay imports, FootyNomad schedule, EUROPA/GLOBAL PropLine).
- PR CI #4946 / run `53192107768`: SUCCESS; 157/157 test files and 1,858/1,858 tests, TypeScript, app build, Cron validation and Wrangler dry-run all passed.
- Post-merge main CI #4947 / run `53192610687`: SUCCESS; 157/157 test files and 1,858/1,858 tests, TypeScript, app build, Cron validation and Wrangler dry-run all passed.
- Cloudflare production deploy #2162 / run `53192610717`: SUCCESS. Production Worker URL: https://moneyball-global.damianwalus3.workers.dev. Worker version ID: `aa7ad83f-a4f0-4110-ac95-56c3e744df15`.
- Post-merge GLOBAL G4 production audit run `53192610677`: SUCCESS.
- D1 schema migration was correctly skipped; this was a code-only fix. Vercel preview remained rate-limited by its free daily deployments quota, but Cloudflare preview and production deploy succeeded.
- **Pending acceptance:** the user must refresh the Android app and manually run one authenticated EUROPA scan. Confirm the new scan passes the ODDS mirror stage and proceeds through history, quote lookup and prediction generation. CI/deploy do not supply the user's login session and do not prove a specific coupon was saved. Coupon save/read-back remains a separate authenticated test.
- **Stage 3 engineering readiness remains 71.67% exact (72% rounded)** for the GLOBAL G3/G4/G6 workstream. This isolated mirror fix does not change that calculation. No authoritative weighted whole-product completion score is recorded; 71.67% must not be represented as the whole Moneyball application percentage.
- Detailed repair and acceptance checkpoint: `docs/checkpoints/CP-D1-ODDS-MATCH-MIRROR-OWNER-FK-AND-SCAN-DIAGNOSTICS-2027-01-01.md`.

---

## Current verified status — PR #866/#867/#868, Vigarchive importer deployed (2026-12-31)

- Latest `main`: `0af477dfed69b832ae3c80197476e1af0df99475`.
- PR #866 merged the Vigarchive Africa history adapter; PR CI #4805 SUCCESS, main CI #4806 SUCCESS, Cloudflare deploy #2113 SUCCESS.
- PR #867 merged development-first chronological batching; PR CI #4807 SUCCESS, main CI #4808 SUCCESS, Cloudflare deploy #2114 SUCCESS.
- PR #868 merged the final status/checkpoint; PR CI #4809 SUCCESS, main CI #4810 SUCCESS, Cloudflare deploy #2115 SUCCESS.
- The deployed Android import path accepts local `matches.csv.gz`/CSV plus up to 50 `odds_1x2` chunks. It processes one selected book at a time (Pinnacle, Bet365, SBOBET, Singbet), joins source rows by `match_id`, retains UTC kickoff/quote timestamp/sequence, and selects the last complete 1X2 update strictly before kickoff. Post-kickoff prices are rejected; duplicate source match IDs with conflicting country/competition/season/kickoff/teams are rejected.
- Scope is limited to Morocco Botola Pro 1 and Algerian Ligue Professionnelle 1, match dates 2024-01-01 through 2026-11-30. It maps those source competitions to G3's canonical Botola Pro and Ligue 1. Prepared batches have <=4,500 rows; the existing authenticated manual importer still enforces exact owner-fixture matching and its quote timestamp/age rules.
- Import batches are sorted oldest-first so the G3 development partition is processed before later validation and untouched holdout if a manual import is interrupted.
- Adapter implementation is deployed and CI-verified, but **no paid archive has been purchased and no odds rows have been imported**. The public Kaggle sample is Egypt-only and validates the data format, not Morocco/Algeria fixture coverage. No vendor contact or owner fixture list disclosure occurred.

### Latest owner G3 audit #125

- Run `53048572012`, generated `2026-12-31T22:28:58.405Z`: report COMPLETE, diagnostic-only, business gate `BLOCKED_MODEL_OR_SAMPLE`, no provider requests.
- 3,259 source rows fetched without truncation; shared archive history 1,225 rows COMPLETE; 1,803 G3 targets; chronological split development 1,081 / validation 361 / untouched holdout 361; forecasts evaluated 364 /304 /317.
- Owner market quote evidence remains 3,114 rows across 191 targets; **0 development targets with market quotes**. Market comparison fixtures 169 total: 52 validation and 117 holdout; 995 complete bookmaker triplets.
- ODDS archive matcher scanned 848 match rows; five same-scope ordered team-pair candidates; three rejected for kickoff mismatch; two unique links; zero ambiguous. This has not added development market-quote coverage.
- Primary model still beats historical baseline, but same-sample market comparison fails the untouched-holdout Brier/log-loss tolerances. Market blending has zero development quote sample; temperature and other challengers remain diagnostic-only. No challenger promoted.

### Latest production G4 / G6

- G4 #402 / run `53048572044`: PASS. 5,182 fresh valid quote rows, 9 scheduled GLOBAL fixtures in the seven-day horizon, 67 bookmakers and 325 complete fixture/provider/bookmaker 1X2 triplets. G4 is availability only; every live candidate still needs its exact fresh quote and EV >= +3%.
- G6 #334 / run `53048572032`: `G6_BLOCKED`. Zero official GLOBAL coupons, zero verified dual-source results, zero settlements in last 24h. No financial or coupon lifecycle records should be fabricated.

### Historical provider position

- OddsPapi: 1,774 eligible targets from the 2026-01-01 history floor; 36 nine-day discovery windows + one catalogue request = **37/80** protected monthly quota requests. Importer is `not_started`, zero discovery windows/historical requests/triplets/quotes. Scheduler is deferred until `2027-01-01T00:00:00Z` (01:00 Brussels). Development has 1,052 targets on/after the history floor and 29 before it.
- OddsRelay: import complete, 525 targets, 209 mapped /316 unmapped; 474 discovery requests, 504 target links, 5,412 quotes saved, 902 complete bookmaker triplets, 5,400 tokens spent /44,600 remaining. Archive starts 2026-11-16 and does not resolve development history.
- API-Football `/odds` has a short seven-day history window and `/odds/live` is not a historical archive; it cannot backfill 2024–2026 development markets.

### Vigarchive source coverage — correct development upper bound

- The source file contains 3,438 Botola Pro 1 and 3,714 Algerian Ligue Professionnelle 1 fixtures, but the latest owner G3 target report shows 122 Botola Pro and 46 Algeria Ligue 1 targets across **all** chronological partitions.
- The seven-league source/product horizons through 2026-11-30 therefore have 142 date-eligible targets across all splits (104 Botola Pro +38 Algeria). Development ends 2026-10-27; the monthly breakdown permits at most 88 Botola Pro (June–October) +25 Algeria (May–October) = **113 possible development targets**, and the exact count requires exact target dates. These are date-eligibility upper bounds, not exact fixture or quote coverage.
- Botola 2 (111 targets) is not in the seven-league product. Exact identity, one-book complete 1/X/2 and source quote timestamp must be verified for each row before import.

### Stage 3 engineering readiness

- **71.67% exact (72% rounded)**; remaining to requested 77%: **5.33 percentage points**.
- Equal-weight readiness ledger: archive history/D1 optimization 100%; historical data source/import integration readiness 95%; G3 diagnostics/reporting 100%; model fit/tuning 35%; G4 fresh prematch odds 100%; G6 coupon/settlement evidence 0%. Mean = `(100 + 95 + 100 + 35 + 100 + 0) / 6 = 71.67%`.
- The historical-source/import workstream is 95% because an alternative source adapter is merged, production-deployed, tested against the public schema and ordered development-first. The remaining 5% is actual licensed archive acquisition, exact Morocco/Algeria fixture/bookmaker coverage measurement, and verified ingestion of at least 30 distinct development fixtures. No missing quote is counted as present.
- G3/G6 business acceptance remains BLOCKED; GLOBAL automatic coupon generation remains disabled. No market or EV thresholds were weakened.

Detailed checkpoint: `docs/checkpoints/CP-GLOBAL-G3-POST-867-VERIFY-2026-12-31.md`.

---
## Current corrected Olivier archive reference — 2026-12-31

- The live Gumroad listing for the dedicated Asia & Africa opening/closing file is **$199**, not $499: 17,689 matches, seven leagues, through 2026-11-30, 832,079 opening/closing prices, five named books, UTC timestamps, 142 columns.
- It contains one row per match and only opening/closing prices. Full every-price-move pre-match timestamps are custom data available on request, not part of this $199 file.
- 142 G3 development fixtures are date-eligible by competition/end date (104 Botola Pro +38 Algeria). This is only an upper bound; bookmaker gaps and missing match prices must be checked. Botola 2 is not covered.
- The public sample is 20 matches. The resolved CSV stores canonical ISO UTC values such as 2020-10-18T11:34:47Z; the HTML blob preview visually inserts spaces around T/Z. The parser accepts both canonical and spaced-preview forms.
- The separate 90-competition All-in-One is $1,490. The separate World Football Master is $199 but contains OddsPortal average-closing prices without per-price UTC proof and is not G3-admissible.
- Sources: https://sportsdataolivier.gumroad.com/l/gxvqou and https://huggingface.co/datasets/oliviersportsdata/Asia-Africa-Football-Timestamped-Odds-Pinnacle-Match-Stats

---
## Current verified release — PR #861–#864, G3/G4/G6 audits (2026-12-31)

- Main commit: `317ee0c24b41b66d454436c0dcccf8db600186f5`; PR #864 merged. PR CI #4796: SUCCESS; Main CI #4798: SUCCESS; Cloudflare deploy #2111: SUCCESS.
- PR #861 added the Olivier 142-column one-row-per-match CSV parser, exact Match_ID/Kickoff_UTC/ordered-team/scope checks and bookmaker-specific Close 1/X/2 parsing. PR #862 added mobile presets for five named books. PR #863 added sequential multi-file CSV import: up to 50 files per batch, each <=4 MB and <=5,000 rows. PR #864 added source timestamp normalization plus current-product/source documentation.
- The parser selects only one bookmaker's own Close 1/X/2 and Close_Time; no mixed-book triplets. It preserves Match_ID and source kickoff, rejects target kickoff differences greater than four hours, requires quote time strictly pre-kickoff and uses the existing 14-day rule.
- The canonical downloadable CSV contains ISO UTC such as `2020-10-18T11:34:47Z`; the HTML blob preview displays spaces around T/Z. Parser accepts both. CI regression test contains the actual public Pinnacle row (Match_ID 2822950, Shanghai Shenhua–Shanghai Port) and a spaced-preview variant. No public sample data has been imported into production.

### Latest owner G3 audit #121

- Run `53024512117`, generated `2026-12-31T19:21:54.445Z`: workflow SUCCESS, report COMPLETE, business gate `BLOCKED_MODEL_OR_SAMPLE`, read-only diagnostic, zero provider requests.
- Source rows fetched 3,259; source rows not truncated; shared archive history 1,225 rows COMPLETE; eligible owner G3 targets 1,803; chronological split development 1,081 / validation 361 / untouched holdout 361; forecasts evaluated 364 /304 /317.
- Linked owner market quote rows remain 3,114 across 191 distinct targets; **development targets with market quotes: 0**. Comparison fixtures: 169 total, 52 validation /117 holdout; 995 complete bookmaker triplets.
- ODDS archive diagnostic: 848 match rows read; five exact ordered team-pair / same-scope candidates; three rejected due kickoff mismatch; two unique target links; zero ambiguous. This has not added development market-quote coverage.
- Model-vs-market on the same fixtures remains unchanged: validation Brier 0.597337 vs market 0.583911 (gap +0.013426; allowed +0.01), log-loss 1.004424 vs 0.986851 (gap +0.017573; allowed +0.02); holdout Brier 0.626744 vs 0.589412 (gap +0.037333; allowed +0.01), log-loss 1.040591 vs 0.984795 (gap +0.055796; allowed +0.02). Holdout fails both main tolerances; no challenger promoted.

### Historical provider progress

- OddsPapi: 1,774 eligible targets from 2026-01-01; 36 nine-day discovery windows + one market catalogue = 37/80 protected monthly requests. Importer status `not_started`, zero discovery queries / history requests / complete triplets / quotes. Scheduler deferred until `2027-01-01T00:00:00Z` (01:00 Brussels). Development has 1,052 targets on/after the history floor and 29 before it.
- OddsRelay: import complete, 525 targets, 209 mapped /316 unmapped; 474 discovery requests, 504 target links, 5,412 quotes saved, 902 complete bookmaker triplets, 5,400 tokens spent /44,600 remaining. Its current archive still does not cover development fixtures dated before 2026-11-16.

### Latest production gates

- G4 #398 / run `53024512090`: PASS. 5,280 fresh valid quote rows, 11 scheduled GLOBAL fixtures in the seven-day horizon, 67 bookmakers, 333 complete fixture/provider/bookmaker 1X2 triplets; 59 stale rows rejected. G4 is availability only, not profitability.
- G6 #330 / run `53024512048`: `G6_BLOCKED`; zero official GLOBAL coupons, zero verified dual-source results, zero settlements in last 24h. No financial or coupon lifecycle records should be fabricated.

### Current Olivier archive

- Current Gumroad listing: **USD 199**, 17,689 matches in seven leagues through **2026-11-30**, 832,079 opening/closing prices across five named bookmakers, 142 columns, one row per match. Each opening/closing price has its UTC recorded time. The standard file is not tick-by-tick; full every-price-move pre-match data is a separate custom request.
- Date/competition overlap: up to 104 Botola Pro +38 Algeria = **142 candidate fixtures (13.1% of 1,081)** through the product end date. Botola 2 (111 targets) is not in the file. This is an upper bound, not verified match or bookmaker-specific complete 1X2 coverage.
- Book coverage is time-dependent: Bet365 covers the whole period; Pinnacle has an Aug 22–Dec 7, 2023 gap; Betfair has an Oct 22, 2024–Sep 15, 2025 gap; from late June to Aug 23, 2026, only Bet365 has prices; 218 matches have no odds.
- Separate All-in-One is USD 1,490 / 90 competitions. Separate World Football Master is USD 199, source-average OddsPortal closing prices without per-price UTC provenance; it remains inadmissible for G3.
- No vendor contact, purchase, sample request, owner-fixture disclosure or quote import has occurred. The app allows up to 50 CSV chunks, each <=4 MB and <=5,000 rows.

### Engineering progress

- Stage 3 engineering readiness remains **70.83% (71% rounded)**; gap to 75%: **4.17 percentage points**.
- Workstream ledger (equal weight): archive history/D1 optimization 100%; OddsPapi discovery/importer/scheduler readiness 90%; G3 diagnostics/reporting 100%; model fit/tuning 35%; G4 fresh prematch odds 100%; G6 coupon/settlement evidence 0%. Mean = 70.83%.
- PR #861–#864 improve the parser and Android import workflow, but do not count as actual timestamped development quote coverage or verified coupon/settlement evidence. Therefore they do not justify increasing the percentage.
- G3 and G6 remain business-blocked; GLOBAL automatic coupon generation stays disabled. No G3 thresholds or EV minimum (+3%) are weakened.

Detailed final checkpoint: `docs/checkpoints/CP-GLOBAL-G3-POST-863-FINAL-2026-12-31.md`.

---
## Superseded source note

The earlier source note in this historical section was based on an outdated/misread listing. The live USD 199 opening/closing product, its 17,689 matches, 832,079 prices and Nov 30, 2026 end date are documented in the current verified release above. Full tick-by-tick data is separate custom data and is not included in the standard file.

---
## Current verified update — PR #859, final CI/deploy and G3/G4/G6 audit (2026-12-31)

- Latest main commit: `1a664f6f641d251376edec53194c5fd5f573bdd6`.
- PR #859 merged: exact overlap review for Olivier Sports Data's timestamped Asia/Africa odds data and updated source/licence/sample documentation. PR CI #4773: SUCCESS.
- Main CI #4774 / run `52983538773`: SUCCESS.
- Cloudflare production deploy #2106 / run `52983538900`: SUCCESS.
- Latest owner G3 audit #114 / run `52982722116`: workflow SUCCESS, report COMPLETE, business gate `BLOCKED_MODEL_OR_SAMPLE`; targets 1,803; chronological split 1,081/361/361; evaluated 364/304/317; shared archive history 1,225 rows COMPLETE.
- Latest G3 quote evidence: 3,114 source-linked quote rows across 191 distinct targets; **zero development targets with market quotes**. Market comparison remains 52 validation / 117 untouched holdout, 995 complete bookmaker triplets. The main model beats the historical baseline but still misses market tolerances on both Brier and log-loss in the later splits.
- Validation same-fixture model/market: Brier 0.597337/0.583911 (gap +0.013426; limit +0.01), log-loss 1.004424/0.986851 (gap +0.017573; limit +0.02). Untouched holdout: Brier 0.626744/0.589412 (gap +0.037333; limit +0.01), log-loss 1.040591/0.984795 (gap +0.055796; limit +0.02). ECE is within the allowed tolerance; G3 remains blocked.
- Latest G4 #392 / run `52983870655`: PASS — 5,136 fresh valid quotes, 9 scheduled GLOBAL fixtures in the seven-day horizon, 67 bookmakers, 325 complete fixture/provider/bookmaker 1X2 triplets; 48 stale rows rejected.
- Latest G6 #324 / run `52983870670`: `G6_BLOCKED` — zero official GLOBAL coupons, zero verified dual-source results, zero official settlements in the last 24 hours. Zero finance mismatches with zero settlement records is not a pass.
- OddsPapi importer remains `not_started`, with 0 discovery windows queried, 0 historical requests, 0 complete triplets and 0 quotes saved. Its resume time is `2027-01-01T00:00:00Z` (01:00 Europe/Brussels). Discovery budget remains 37/80 quota-metered requests, 36 nine-day windows plus one market-catalogue call.
- Olivier source lead: G3 currently has 122 Morocco Botola Pro, 111 Botola 2 and 46 Algeria Ligue 1 development fixtures. The publicly documented seven-league Africa/Asia file lists Botola Pro and Algeria Ligue Professionnelle 1, not Botola 2. At most 104 Botola Pro + 38 Algeria targets = 142 development fixtures fall on/before the vendor's 2026-11-30 advertised archive end; this is a date-eligibility upper bound, not verified match or quote coverage. The free public sample is 20 matches; custom sample is up to 25 matches. Full 90-competition All-in-One is advertised at USD 1,490, but the Asia/Africa pack/custom extract price is not confirmed. No vendor contact, purchase or data import has occurred.
- All new model challengers remain diagnostic-only. xG coverage is 0 for development; league baseline, Elo, Dixon-Coles/temperature and draw calibration have not passed unchanged market acceptance rules. No challenger is applied to live scanning.
- Stage 3 engineering readiness remains **70.83% (71% rounded)**. Business acceptance is still BLOCKED; GLOBAL automatic coupon generation remains disabled.
- Detailed final checkpoint: `docs/checkpoints/CP-GLOBAL-G3-POST-859-VERIFY-2026-12-31.md`.

---

## Current verified update — Olivier timestamped Asia/Africa pack correction (2026-12-31)

- Main commit after the Olivier CSV parser: `23782cbac2aefb1fa0bad17941e2208147b95fac`; PR #861 merged. PR CI #4780, Main CI #4781 and Cloudflare deploy #2108: SUCCESS.
- The current dedicated Asia/Africa product is **USD 199**: 17,689 matches in seven top flights through 2026-11-30; 832,079 opening/closing prices, five named books, and UTC times. The source CSV time fields include spaces around ISO T and Z. Product page: https://sportsdataolivier.gumroad.com/l/gxvqou
- Of G3's 1,081 development targets, 104 Botola Pro + 38 Algeria fixtures = at most **142 date-eligible candidates (13.1%)** through 2026-11-30. These are not verified fixture/quote matches; Botola 2 (111 targets) is not in this package.
- The separate $1,490 All-in-One covers 90 competitions through 2026-11-30; its date-eligible upper bound across Botola Pro/Algeria is 142 targets. The separate $199 World Football Master is OddsPortal average-closing data without per-price UTC timestamps and is not accepted as G3 market evidence.
- Public free sample: 20 matches; no sample or product has been requested or purchased. No owner fixture list was sent to the seller.
- PR #861 adds bookmaker-specific CSV parsing, exact kickoff checks and normalization of the source's spaced UTC timestamps. PR #862 adds mobile presets and PR #863 multi-file import. Import remains manual, up to 50 CSV chunks, each max 4 MB / 5,000 rows.
- G3 #117 remains `BLOCKED_MODEL_OR_SAMPLE`, with zero development market quote coverage. G4 #394 PASS; G6 #327 BLOCKED. Stage 3 engineering readiness remains **70.83% (71% rounded)**. GLOBAL automatic coupon generation remains disabled.
- Detailed source review: `docs/checkpoints/CP-GLOBAL-G3-HISTORICAL-ODDS-SOURCE-REVIEW-2026-12-31.md`.

---

## Current verified update — PR #851–#857 and official G3/G4/G6 audit (2026-12-31)

- Main commit: `55271fa3328b46064b7779064cdb51e8df6b2f41`.
- CI #4769: SUCCESS; Cloudflare production deploy #2104: SUCCESS; TipsAudit #26: SUCCESS.
- PR #851–#857 are merged. They add archive-floor diagnostics, a 37/80 discovery budget preflight, xG/league-baseline/draw-calibration shadows, development-first historical import ordering, and the G3 benchmark timeout correction. All associated PR CI passed.
- Owner G3 audit #113 / run `52981540855`: report COMPLETE, business gate `BLOCKED_MODEL_OR_SAMPLE`; targets 1,803; chronological split 1,081/361/361; evaluated 364/304/317; shared archive 1,225 rows COMPLETE.
- Development market-quote coverage remains **0**. Validation/holdout market samples 52/117; 995 complete bookmaker triplets. Primary-model holdout Brier gap +0.037333 (limit +0.01) and log-loss gap +0.055796 (limit +0.02); no challenger promoted.
- OddsPapi preflight: 1,774 targets on/after 2026-01-01; 36 discovery windows + one market-catalogue call = 37 requests within the protected reserve of 80. 1,052/1,081 development targets are date-eligible; 29 predate the documented archive floor. Importer is still deferred until `2027-01-01T00:00:00Z` / 01:00 Brussels; zero historical requests or quote rows yet.
- League-baseline shadow: 9 candidates, selected 365-day half-life / venue shrinkage 8; fails unchanged market criteria. Draw calibration: 6 candidates, selected multiplier 1.0 (no change); fails unchanged criteria. xG shadow: 0 complete xG fixtures in development; no selection. All remain diagnostic-only.
- G4 audit #390 / run `52981540930`: PASS — 5,136 fresh quotes, 9 scheduled fixtures, 67 bookmakers, 325 complete 1X2 triplets; 48 stale rows rejected.
- G6 audit #322 / run `52981540850`: `G6_BLOCKED` — zero official GLOBAL coupons, zero verified dual-source results, zero settlements in last 24h.
- OddsPapi readiness workstream moved from 85% to 90% after deployed discovery-budget preflight and development-first import order. Model fit/tuning stays 35% because no challenger meets the unchanged market rules. Stage 3 engineering progress is **70.83% (71% rounded)**. Business acceptance remains BLOCKED; GLOBAL generator remains disabled.
- Full checkpoint: `docs/checkpoints/CP-GLOBAL-G3-POST-856-AUDIT-2026-12-31.md`.

---

## Current verified update — PR #849/#850 and official post-deploy G3/G4/G6 audit (2026-12-31)

- PR #850 merged to main: https://github.com/damianwalus3-jpg/moneyball-global/pull/850; transient OddsPapi 429/5xx/network failures now use persisted bounded retry times and preserve the importer cursor. PR CI #4749: SUCCESS.
- PR #849 merged to main: https://github.com/damianwalus3-jpg/moneyball-global/pull/849; exhaustive bookmaker-batch invariants cover 1–300 bookmaker slugs and the 18-request scheduled-step cap. PR CI #4750: SUCCESS.
- Latest main commit at audit time: `c6dd912d8a8396aadb1326646af444b715aa3360`; Main CI #4752: SUCCESS; Cloudflare production deploy #2097: SUCCESS.
- Owner G3 audit #106 / run `52974932132`: report COMPLETE, business gate `BLOCKED_MODEL_OR_SAMPLE`; 1,803 owner targets, development/validation/holdout 1,081/361/361; evaluated 364/304/317; shared archive 1,225 rows complete. Market samples: validation52/holdout117; 995 complete bookmaker triplets; development market quotes0. Holdout model-market Brier difference +0.037333 (limit +0.01) and log-loss +0.055796 (limit +0.02); no challenger promoted.
- G4 audit #383 / run `52974932088`: PASS — 5,136 fresh quote rows, 9 scheduled GLOBAL fixtures in the seven-day horizon, 325 complete 1X2 fixture/provider/bookmaker triplets, 67 bookmakers; 48 stale quote rows rejected. G4 is availability, not profitability.
- G6 audit #315 / run `52974932062`: `G6_BLOCKED` — zero official GLOBAL coupons, zero verified dual-source results, zero official settlements in last 24h.
- OddsPapi remains deferred until `2027-01-01T00:00:00Z` / 01:00 Brussels; no history requests or quote rows have been imported. OddsRelay archive begins 2026-11-16 and cannot cover any of the 1,081 development targets; TipsAudit has zero exact fixture candidates.
- OddsPapi backoff and batch safeguards are deployed, moving its readiness workstream from 80% to 85%. Stage 3 engineering progress is **70.00% (70% rounded)**. Business acceptance is still BLOCKED; GLOBAL generator remains disabled.
- A reporting-only diagnostic now reports the OddsPapi archive-floor eligibility by chronological split; it does not change the split or business gate.
- Full checkpoint: `docs/checkpoints/CP-GLOBAL-G3-POST-850-AUDIT-2026-12-31.md`.

---

## Current verified update — PR #847 and latest official G3/G4/G6 audit (2026-12-31)

- PR #847 merged to main: https://github.com/damianwalus3-jpg/moneyball-global/pull/847; merge commit `506446da151d72fd265603a2c899210284c58429`.
- CI #4743 / run `52973218907`: SUCCESS — 1,752 tests across 149 files; TypeScript, production build, Cloudflare Cron validation and Wrangler dry-run all PASS.
- Test-only change: isolate the G3 recency/venue leakage test from unrelated full-report challenger computations; preserve the 15-candidate and future-outcome invariance assertions. No runtime/model/coupon behavior changed.
- Latest owner G3 audit #102 / run `52972050313`: audit COMPLETE, business gate `BLOCKED_MODEL_OR_SAMPLE`; 1,803 owner-verified targets, splits 1,081/361/361, evaluated 364/304/317; shared archive 1,225 rows COMPLETE; 0 development targets with market quotes; validation/holdout market samples 52/117; 995 complete bookmaker triplets.
- Same-fixture model-market gap still fails established G3 tolerances, especially untouched holdout Brier +0.037333 (limit +0.01) and log-loss +0.055796 (limit +0.02). Development-only model challengers remain shadow-only.
- Latest G4 #379 / run `52972050192`: PASS — 5,134 fresh quotes, 9 future fixtures with complete 1X2, 325 complete provider/bookmaker triplets, 67 bookmakers; 48 stale rows rejected. G4 is availability, not profitability.
- Latest G6 #311 / run `52972050122`: `G6_BLOCKED` — zero official GLOBAL coupons, zero dual-source verified coupon results, zero settlements in last 24h.
- OddsPapi discovery importer remains deferred, zero historical requests/quotes, resume recorded `2027-01-01T00:00:00Z` / 01:00 Brussels. The free `/v4/historical-odds` endpoint is not monthly-quota metered, but requires 3 seconds between calls, max 3 bookmakers/call, settled fixtures on free plan and has history since Jan 2026 (official docs linked in checkpoint).
- Stage 3 engineering progress remains **69.17% (69% rounded)**; PR #847 is CI hardening and does not change the workstream average. Business acceptance remains BLOCKED; GLOBAL generator remains disabled.
- Full checkpoint: `docs/checkpoints/CP-GLOBAL-G3-POST-847-AUDIT-2026-12-31.md`.

---

## Current verified update — PR #845 and official post-deploy G3/G4/G6 audit (2026-12-31)

### Merged and deployed
- PR #845 merged to main: https://github.com/damianwalus3-jpg/moneyball-global/pull/845.
- Merge commit: `bccb87446619a62ccd82a5b499e45462a9d7e023`.
- PR CI #4739, main CI #4740 and Cloudflare production deploy #2092: SUCCESS.
- The optimized chronological Elo blend is a read-only G3 diagnostic shadow. It computes country/competition Elo snapshots once per target, respects the three-hour result-availability cutoff, rejects missing scores and chooses blend weight only on development. It does not change live scanning or coupon rules.

### Official owner G3 audit #101
- Actions run `52971371814`, generated `2026-12-31T13:17:09Z`: workflow SUCCESS, read-only audit COMPLETE, business gate `BLOCKED_MODEL_OR_SAMPLE`.
- Owner-verified targets 1,803; development/validation/untouched holdout 1,081/361/361; forecasts 364/304/317.
- Shared archive read COMPLETE: 1,225 rows; 197 duplicates ignored; no source truncation.
- Primary model still beats the historical baseline, but same-fixture market comparison fails: validation model/market Brier 0.597337/0.583911 and log-loss 1.004424/0.986851; holdout model/market Brier 0.626744/0.589412 and log-loss 1.040591/0.984795.
- Development targets with historical market quotes: 0. Market samples: validation52/holdout117; 995 complete bookmaker triplets.

### New diagnostic challengers
- Elo shadow: four weights, selected 0.30 only on development; coverage dev360/364, validation301/304, holdout317/317. Full validation Brier/log-loss 0.622875/1.040747; holdout 0.624234/1.037402. Same-market holdout Brier/log-loss 0.622662/1.036398 vs market 0.589412/0.984795. Not promoted.
- Dixon–Coles shadow: 25 candidates; selected rho +0.05 and temperature1.35 on development. Previous official post-#843 benchmark showed worse full validation/holdout metrics than primary model. Not promoted.
- Neither shadow changes live predictions or coupon eligibility.

### Official G4 and G6 after deployment
- G4 #378 / run `52971371835`: PASS — 5,134 fresh quote rows, 9 fixtures with complete 1X2 triplets, 325 complete provider/bookmaker triplets, 67 bookmakers; 48 stale quotes rejected.
- G6 #310 / run `52971371784`: BLOCKED — zero official GLOBAL coupons, zero dual-source verified coupon results and zero official settlements in the last 24 hours.

### Import and progress
- OddsPapi remains deferred due exhausted request quota; resume recorded for 2027-01-01 00:00 UTC / 01:00 Europe/Brussels. Zero historical requests or quote rows have been imported.
- Stage 3 engineering progress: **69.17% (69% rounded)**. Model-fit workstream moved from 30% to 35% solely for implementation/benchmark completion of two diagnostic challengers; this is not a model-quality pass.
- Stage 3 business acceptance remains BLOCKED; GLOBAL automatic coupon generation remains disabled.
- Full checkpoint: `docs/checkpoints/CP-GLOBAL-G3-POST-845-AUDIT-2026-12-31.md`.

---
## Current verified update — PR #843: G3 Dixon–Coles shadow and post-deploy audit (2026-12-31)

### Merged and deployed
- PR #843 merged into main: https://github.com/damianwalus3-jpg/moneyball-global/pull/843.
- Merge commit: `e2fed0bad0da8f3a224167bc32ba770fd4fefbe9`.
- Branch CI #4734 and post-merge Main CI #4735: SUCCESS.
- Cloudflare production deploy #2090: SUCCESS.
- The shadow is diagnostic-only; it preserves exact country/competition scope and availability-aware last-17 form history. It does not alter live model output or coupon rules.

### Latest owner G3 audit
- Owner G3 read-only audit #99: SUCCESS; generated 2026-12-31 13:04:18 UTC.
- Source rows fetched 3,252; no truncation. Shared archive history 1,225 rows, COMPLETE.
- Owner-verified targets 1,803; development/validation/untouched holdout targets 1,081/361/361; evaluated 364/304/317.
- Business gate remains `BLOCKED_MODEL_OR_SAMPLE`.
- Model beats historical baseline, but the same-fixture market comparison still fails: validation model/market Brier 0.597337/0.583911 and log-loss 1.004424/0.986851; holdout model/market Brier 0.626744/0.589412 and log-loss 1.040591/0.984795.
- Development market quote coverage remains zero; validation/holdout market samples 52/117; 995 complete bookmaker triplets.

### New model shadow
- 25 Dixon–Coles/temperature candidates were evaluated using development only.
- Selected development-only parameters: recency half-life 180 days, venue shrinkage 8, Dixon–Coles rho +0.05, 1X2 temperature 1.35.
- Shadow validation metrics: Brier 0.623254, log-loss 1.039412; holdout Brier 0.631190, log-loss 1.048631.
- This shadow did not improve on the primary model on the full validation/holdout samples and was not promoted.

### G4/G6 after deployment
- G4 run #376: PASS — 5,134 fresh quote rows, 9 fixtures with complete 1X2 triplets, 325 complete bookmaker triplets, 67 bookmakers.
- G6 run #308: BLOCKED — zero official GLOBAL coupons, zero dual-source verified results, zero official settlements in the last 24 hours.

### Import and progress
- OddsPapi remains deferred because the provider quota is exhausted; recorded resume is 2027-01-01 00:00 UTC / 01:00 Europe/Brussels. Zero historical requests or quote rows have been imported.
- OddsRelay archive remains 525 targets, 209 mapped, 316 unmapped, with 902 complete triplets; it does not cover development. TipsAudit found zero exact fixture candidates.
- Stage 3 engineering progress remains 68.33% (68% rounded); acceptance remains BLOCKED until G3/G4/G6 criteria independently pass.
- Full checkpoint: `docs/checkpoints/CP-GLOBAL-G3-POST-843-AUDIT-2026-12-31.md`.

---
## Current verified update — PR #731: coupon-page main predictions D1 read fix (2026-12-28)

### Merged and deployed
- PR #731 merged to main: https://github.com/damianwalus3-jpg/moneyball-global/pull/731.
- Merge commit: `62474701bb931e194cb4ed0015d69975ec13f5d3`.
- Exact-head CI #4305: **SUCCESS** — 1,588 tests across 133 files; TypeScript, production build, Cron validation and Wrangler dry-run passed.
- Post-merge CI #4306: **SUCCESS**.
- Cloudflare production deploy #1974: **SUCCESS**.
- Production health: `ok=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds each **31/31 migrations**, no missing tables.

### What changed
- Coupon-page current-match predictions are read directly using the existing `predictions_owner_match_idx(owner_id, match_id)`.
- Removed the former two-query ID lookup (match_id to prediction IDs, then prediction IDs back to full rows).
- Serialized the two reads on the operational main D1 database; independent prediction shards A/B remain parallel.
- All predictions for selected fixtures are returned. No LIMIT, model filter, or coupon rule was weakened.

### Remaining Android acceptance
- Deployment and public database health are confirmed.
- The authenticated Android coupon-page query still needs one user-side retry. Reload normally, keep the saved API-Football key and local storage, then allow the current generator to retry once.
- A page load with zero eligible coupons is valid; no pick will be forced through the existing quality gates.

### Checkpoint
- `docs/checkpoints/CP-COUPON-PAGE-MAIN-PREDICTIONS-503-2026-12-28.md`.

## Current verified update — PR #730: EUROPA evidence refresh 503 recovery (2026-12-28)

### Merged and deployed
- PR #730 merged to main: https://github.com/damianwalus3-jpg/moneyball-global/pull/730.
- Feature merge commit: 7e0f384bf2ffaa821ec172ede11281afdc5801e8.
- Latest main after checkpoint documentation commits: 068449b0a2ce4110798af25a3274ab2ba86318e1.
- Exact-head CI #4298: SUCCESS — 1,584 tests, TypeScript, build, Cron validation and Wrangler dry-run passed.
- Post-merge CI #4299: SUCCESS.
- Latest main CI #4301: SUCCESS — 132 test files and 1,584 tests passed; TypeScript, production build, Cron trigger validation and Wrangler dry-run passed.
- Cloudflare deploy #1969: SUCCESS.
- Latest main Cloudflare deploy #1971: SUCCESS.
- Latest production health: ok=true, auth_crypto_ready=true, schema_ready=true; main, predictions_a, predictions_b and odds each 31/31 migrations, no missing tables.

### What changed
- The immediate post-scan same-day EUROPA coupon generation no longer repeats the expensive D1 history/archive/prediction rebuild. It evaluates the committed scan output.
- Existing evidence refresh remains available for materially changed later same-day D1 evidence, but an identical data fingerprint short-circuits before the refresh request.
- Successful fingerprints persist in the existing local generator report, so a page reload does not repeat the same work for unchanged data.
- If an older local report for the same scan contains EUROPA_EVIDENCE_REFRESH_FAILED, the first retry uses already committed scan output once and skips the redundant endpoint. It then stores a successful source fingerprint. Later genuine data changes can still use the refresh endpoint.
- The evidence-refresh endpoint now serializes heavy main-D1 reads and returns a safe diagnostic stage and D1 error class for failures.
- JUTRO and GLOBAL remain excluded from same-day evidence refresh.

### Preserved rules
- Coupon quality gates, model and market probabilities, history requirements, odds freshness, EV thresholds, stakes and wallet logic are unchanged.
- No existing coupon or ledger entries were rewritten. No picks or coupons are forced through failed gates.
- No ambiguous D1 write is automatically replayed.

### Remaining Android acceptance
- Production deployment and health checks are successful.
- The authenticated Android generator flow still needs one user-side retry because this session cannot access the user's private browser session or locally stored API-Football key.
- Reload Moneyball normally (do not clear app data or the locally saved API-Football key), open Mecze, select Europa → Dzisiaj if repeating the screenshot's same-day case, and let the existing completed scan continue to the generator. Do not repeatedly press scan.
- Expected: the old EUROPA_EVIDENCE_REFRESH_FAILED endpoint call is skipped for this same scan; the generator runs the normal existing gates from committed D1 scan data.
- If no candidate passes the gates, no coupon is created. If a later evidence refresh is triggered by new data and fails, the response now includes diagnostic_stage and diagnostic_code.

### Checkpoint
- docs/checkpoints/CP-EUROPA-EVIDENCE-REFRESH-503-2026-12-28.md.

## Current verified update — PR #729: EUROPA tomorrow D1 503 reduction (2026-12-28)

### Merged and deployed
- PR #729: https://github.com/damianwalus3-jpg/moneyball-global/pull/729.
- Merge commit: `6b336e7b6c27bbce49e0def5557b1cc348cf6d6d`.
- Branch CI #4292: **SUCCESS**.
- Post-merge CI #4293: **SUCCESS** — 1,579 tests across 132 test files; TypeScript, production build, Cron validation and Wrangler dry-run passed.
- Cloudflare production deploy #1966: **SUCCESS**.
- Production Worker version: `fd795a19-0938-4fb8-8c0f-7da868ec17b4`.
- Post-deploy health: `ok=true`, `auth_crypto_ready=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds each **31/31 migrations**, no missing tables.

### What changed
- The EUROPA existing-fixture scan query no longer reads every stored API-Football fixture for the owner. It uses only the indexed branches scoped to the requested Brussels date.
- GLOBAL retains its distinct bounded query and is unchanged.
- Session/latest-scan preflight reads now have bounded retries only for classified D1 overloads; scan-run creation is now inside the structured error boundary.
- A generic D1 503 now includes the failing endpoint. Preflight errors include a safe diagnostic stage and D1 error classification.

### Caution
- The screenshot showed a generic 503 without endpoint or stage. The unbounded EUROPA history query was a concrete avoidable D1 read and has been removed; however the screenshot alone cannot prove it was the unique runtime trigger.
- Production health verifies the D1 bindings and migrations, not an authenticated user scan. A fresh Android EUROPA Jutro scan is still required to close runtime acceptance.

### Checkpoint
- `docs/checkpoints/CP-EUROPA-TOMORROW-D1-503-2026-12-28.md`.

## Current verified update — PR #694: EUROPA chronological Elo shadow (2026-12-28)

### Merged and deployed
- PR #694 merged into main: https://github.com/damianwalus3-jpg/moneyball-global/pull/694
- Merge commit: d35fa578c96300d08ad3a1a64a6416c4ca1e2b55.
- Branch CI on cc63dda690b2490f72fda3f6b3bb6fc54e842870: **SUCCESS** — 1,551 tests across 130 test files, Supabase Edge Function type-check, D1 validation, TypeScript, build, Cron handler validation and Wrangler D1 dry-run.
- Cloudflare PR preview build: **SUCCESS** (5b15b143-b689-4c6c-8cc4-60fe58681fec).
- Main CI: **SUCCESS**; Cloudflare production deploy: **SUCCESS** (workflow 52289660194).
- Production Worker version: c88b0df0-a046-4a37-930a-ea9f3e66e60f.
- Production D1 health after deploy: ok=true, schema_ready=true; main, predictions_a, predictions_b and odds each **30/30 migrations**, zero missing tables. No new D1 migration was required.

### What is now live
- The EUROPA match scan calculates a separate **Poisson 730-day + Elo 30% shadow challenger** when the exact archived country and competition can be established and full pre-kickoff league context is available.
- Elo shadow context is capped at 40 leagues per scan and 1,200 completed historical fixtures per league. It uses initial Elo 1500, K=20, +60 home advantage, strict chronological updates and requires at least three prior league appearances for both target teams.
- Per-match data_coverage.european_elo_shadow stores challenger status, market probabilities and baseline Poisson probabilities. The match UI labels it as **shadow-only** and scan summary shows ready/unavailable counts.
- Frozen first bookmaker quote snapshots are preserved; the shadow data may refresh without changing those quote fields.
- The UI now displays the correct EUROPA history gate **10/10 + 55%** (not the old 4/4 wording).

### Strictly unchanged
- Production Poisson remains the sole model used for verdicts, selections, live quotes, EV, coupon eligibility and MAIN/MEGA generation. Elo shadow probabilities do not select markets, determine EV or enter coupons.
- GLOBAL analysis is isolated and does not run this European challenger.
- EUROPA minimum 10 verified matches per team, coverage >=55%, P>65%, fresh confirmed prematch odds and EV>=+3% remain unchanged.
- Production EUROPA history still starts at 2025-01-01. The 2024 archive extension failed the paired chronological coupon-quality acceptance rule and remains disabled.
- No coupon, bankroll, stake, payout or settlement records were modified.
- A post-deploy EUROPA scan has not yet been run to populate current fixture-level Elo shadow values; the feature is deployed and will populate when the next EUROPA scan runs.

### Related checkpoint
- docs/checkpoints/CP-EUROPA-ELO-30-SHADOW-2026-12-28.md.

## Current verified update — PR #727: EUROPA next-day analysis (2026-12-28)

### Merged and deployed
- PR #727 merged into `main`: https://github.com/damianwalus3-jpg/moneyball-global/pull/727.
- Merge commit: `391082672106f295e1a24722ff1bbb14faee0e56`.
- Branch CI #4284 on `2d1d3761876b6d72e13ee6bbee8ee0b20878651c`: **SUCCESS** — 1,572 tests, Supabase Edge Function type-check, D1 checks, TypeScript, production build, Cron handler validation and Wrangler dry-run all passed.
- Post-merge main CI #4285: **SUCCESS**.
- Cloudflare production deploy #1961: **SUCCESS**; deploy step completed, post-deploy D1/index checks and both password-login smoke tests passed.
- Production health read: `ok=true`, `auth_crypto_ready=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds each **31/31 migrations**, zero missing tables.

### What is now live
- Authenticated Matches page has a `Dzisiaj / Jutro` selector for EUROPA. Jutro targets exactly the next Europe/Brussels calendar day.
- Browser API-Football fixture discovery uses the selected target date and retains the standard geographic-European, senior-men, league/catalogue exclusions.
- Tomorrow results use a separate browser odds cursor (`europe_tomorrow`) and separate D1 scan source `API-Football Europe Tomorrow + D1 Poisson`. The match list and latest-scan report are keyed by both selected date and mode.
- Tomorrow reuses verified D1/archive history and the current Poisson model; the available Elo shadow context is retained as diagnostic-only and does not replace production Poisson selections.
- Exact fresh bookmaker markets/odds, pre-match status, quote freshness, probability, model-history and EV checks remain unchanged. The saved API-Football key remains local in the Android browser. Daily/minute quotas, pacing and cooldown protection remain active.
- Tomorrow's optional extra API-Football team-history request batch is disabled to reserve provider budget for fixture/odds discovery; existing verified D1/archive team histories are reused.
- Tomorrow is analysis-only. Its scan success path does **not** call the automatic MAIN/MEGA/JACKPOT/TADZIA coupon generator; today's coupons, bankroll, stakes and settlements are not modified. GLOBAL remains today-only.
- The date-scoped Matches view and scan report are isolated. The separate `/statystyki` page remains a cumulative all-time statistics view; do not describe it as a new date-filtered dashboard.

### Android acceptance still pending
- No authenticated tomorrow scan has been run from the user's Android browser after deployment. The API-Football browser key remains local and was not moved to the server or exposed.
- User should open Mecze → Europa → Jutro → `Analizuj mecze na jutro`, then confirm the fixture date is the next Brussels day, the separate scan run and predictions/quotes are present in D1, and no automatic coupon write occurred.
- An empty or sparse tomorrow fixture list, insufficient archived history, or missing fresh quotes should be reported as unavailable coverage, never turned into forced selections.

### Related checkpoint
- `docs/checkpoints/CP-EUROPA-TOMORROW-ANALYSIS-2026-12-28.md`.

# MONEYBALL GLOBAL 2.0 — durable project state

Last verified: 2026-12-27 (Europe/Brussels)

## Current verified update — PR #683: GLOBAL G3 source-scope and D1 load hardening (2026-12-27)

### Merged and deployed
- PR #683 merged into `main`: https://github.com/damianwalus3-jpg/moneyball-global/pull/683
- Merge commit: `a682f13ec70310026a3718c3eade0fede63352ee`.
- Branch CI #52171962848: **SUCCESS**. Unit tests, Supabase Edge Function type-check, D1 migration utility checks, Node 26 egress relay checks, TypeScript, app build, Cron handler validation and Wrangler D1 dry-run all passed.
- Cloudflare PR preview build `61a354b5-5ada-4838-b5b6-29d0505a09b8`: **SUCCESS**.
- Post-merge main CI #52172248540: **SUCCESS**.
- Main Cloudflare Workers build `0a1eb94d-ea1a-47fb-b859-b8074a13341a`: **SUCCESS**.
- Deploy workflow #52172248510: **SUCCESS**; deploy step completed. Post-deploy D1/index checks all **SUCCESS**.
- Production health read: `ok=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds D1 databases each ready at **29/29 migrations**, zero missing tables. The health endpoint still explicitly reports `production_cutover=false`; do not reinterpret that separate data-cutover flag as complete.
- Vercel's independent build status remains blocked by its free build-rate limit. Vercel is not the production host; Cloudflare Worker deployment succeeded.

### What PR #683 changed
- Removed the Odds-API.io England Premier League-only archive from GLOBAL scheduled history ingestion. England is geographic Europe and its sample was not valid evidence for non-European GLOBAL targets.
- Kept a read-only legacy status route, but `initialize` and `step` now fail closed with `ODDSAPIIO_G3_SOURCE_OUTSIDE_GLOBAL_SCOPE` before D1 is queried or written.
- Removed the misleading Odds-API.io import action from the GLOBAL match-history UI; a clear explanation remains.
- Restricted shared results-archive reads to target fixtures where at least one team still needs part of the full 17-prior-match model window in the exact country and competition. The model's 17-match window is preserved; this does not just stop at the four-match minimum.
- If the optional shared D1 archive query hits `D1_RESOURCE_LIMIT`, the G3 report falls back to owner-verified history and explicitly reports `OWNER_HISTORY_ONLY_D1_RESOURCE_LIMIT`. This does not add synthetic history or relax any G3 gate.
- EUROPA market logic, coupon/statistics separation, G3/G4/G6 thresholds, wallet records and existing match/quote rows were not changed.

### Fresh post-merge audits
- Read-only owner G3 audit run #52172248500 completed **SUCCESS**, report generated 2026-12-27T21:12:38Z:
  - 3,104 owner-history rows read; 1,757 eligible GLOBAL market targets.
  - 780 shared archive history rows loaded.
  - 120 valid saved 1X2 quote rows / 20 complete bookmaker triplets, linked to only **2 distinct fixtures**.
  - Validation market sample: **0**; untouched holdout market sample: **2**.
  - TipsAudit: 9,594 valid source rows, **0 exact target fixture candidates**.
  - G3 gate remains `BLOCKED_MARKET_COMPARISON_UNAVAILABLE`. Minimum is still 30 validation + 30 untouched-holdout fixtures with exact linkage and timestamped pre-kickoff 1X2.
- Production G4 audit run #52172248542 completed **SUCCESS / PASS**, report generated 2026-12-27T21:12:43Z:
  - Seven-day Europe/Brussels horizon: 8 scheduled GLOBAL fixtures with fresh odds; zero GLOBAL fixtures scheduled today (2026-12-27).
  - 1,326 fresh valid quote rows, 65 named bookmakers and 442 complete same-fixture/provider/bookmaker 1X2 triplets.
  - G4 is operational coverage only; every actual selected market still needs its exact current quote and EV >= +3%. This is not an ROI/profit claim.
- G6 remains **BLOCKED**: no official GLOBAL coupons, no dual-source verified GLOBAL coupon results and no GLOBAL settlements in the audit window. The GLOBAL coupon generator stays locked.

### Worldwide results archive and current odds availability
- Live health reports OpenFootball v4 active: 140 archive league-seasons, 134 complete, 0 running, 6 failed; 27,912 fixtures and 27,912 results imported. These are match/results history, **not bookmaker odds**. Egypt remains excluded by policy.
- PropLine scheduler reports 83 matches seen, 32 queried, 9 provider fixtures, 8 fixtures with quote rows and 1,326 quotes saved. Its current catalog includes selected non-European leagues such as A-League, Argentina Primera, Brasileirão, J1/J2, Liga MX, MLS and Saudi Pro League; its current response marks Iran, Jamaica, Libya and Morocco scopes as `sport_not_active`.
- API-Football Pro G3 importer is a recent seven-day supplement only (22 targets still pending in the last health snapshot) and is subject to the shared rate-limit circuit breaker. It does not backfill older 2025/2026 prices.
- OddsPapi free discovery quota remains deferred until the documented reset `2027-01-01T00:00:00Z`; scheduled continuation must respect the account quota and resume naturally. No quota was bypassed.

### Historical source conclusion — unchanged
- No free, legally reusable, automated source has been verified to provide enough exact non-European GLOBAL fixtures with bookmaker-attributed, timestamped pre-kickoff 1X2 evidence for both G3 samples.
- TotalCorner remains the strongest technical candidate (official API advertises broad worldwide historical odds and time-stamped movements), but its free trial is only 30 requests for 24 hours and terms restrict ordinary use to personal/non-commercial unless business use is cleared. No key/account was provisioned and no purchase was made.
- The public World timestamped dataset advertises 201,825 matches / 90 competitions, and the Asia-Africa dataset 17,689 matches / 7 leagues; both expose only a 20-match free sample and declare a single-commercial-user licence. They are not a free, reusable full archive and were not imported.
- Do not use kickoff times as fabricated quote timestamps or scrape restricted bookmaker sites.

### Next safe sequence
1. Allow the scheduled OddsPapi historical importer to resume after its documented UTC quota reset; no manual hammering.
2. Allow the API-Football recent-history importer to resume only when the shared circuit breaker permits it.
3. Continue scouting genuinely free and rights-cleared non-European sources; test exact target fixture overlap before importing anything.
4. Re-run read-only G3 after valid new quotes are saved. Keep 30/30 validation and 30/30 untouched-holdout thresholds.
5. Keep G4 candidate-specific price/EV and G6 genuine coupon lifecycle requirements unchanged. Do not unlock GLOBAL coupon generation before G3 + G4 + G6 pass.
6. Do not change project-wide completion percentage without a refreshed denominator and accepted evidence.



## Current verified update — PR #509: GLOBAL history batch and pre-match targeting (2026-12-23)

- User's authenticated Android scan (13:57 CET) showed 59 world fixtures, 31 pre-match fixtures, 28 started/finished/not pre-match, 4/31 with sufficient history, API-Football history 10/110 requests, 85 results received/saved, 100 pending and partial history.
- Root causes confirmed in code: the history browser collector built lookups from all 59 fixtures (including started/finished) even though only 31 were eligible for pre-match analysis; it also imposed an application-level hard cap of ten team history requests per manual GLOBAL scan.
- PR #509 merged to main as `5b226a25d196bd889237601dfdd16fa464d6e67c`: https://github.com/damianwalus3-jpg/moneyball-global/pull/509.
- New helper selects only future API-Football NS fixtures and same-Brussels-day TBD fixtures for browser history requests. Live, finished, postponed/cancelled, old TBD and malformed fixtures no longer consume requests.
- Paid-plan history batch cap increased from 10 to 100. Actual budget remains the minimum of confirmed daily remaining, live `X-RateLimit-Remaining` minute header (when present), missing uncached team/league/season lookups and 100. Free/unknown plan fallback remains eight with 7.5-second pacing.
- Pro/Ultra/Mega requests are paced at 500 ms (2 requests/second / 120 per minute), below the official Pro ceiling of 300/minute / 5 per second. No cooldown bypass or key rotation.
- 12-hour cache keyed by team + league + season remains; repeated scans reuse cached history.
- Completed scan diagnostics now expose budget, plan, daily limit/remaining, minute remaining and pacing interval, alongside requested/cached/pending counts.
- PR-head CI #51340930340 SUCCESS: 96/96 test files, 1157/1157 tests, TypeScript, build, Cron handler validation and Wrangler dry-run all passed.
- Latest post-merge main CI #51342476905 SUCCESS; latest Cloudflare production deploy #51342476910 SUCCESS at deployed main commit `38a11d48ada71cbd4e59d2bffce00b674dfa4d9d`; Worker version `82c27914-d9f5-4f2f-98e2-46a25934cd97`.
- Post-deploy live `/api/d1/health`: `ok=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds D1 databases each ready with 17/17 migrations and no missing tables. OpenFootball v4 is active: 83 completed league seasons, 18,283 fixtures, 18,283 results, 0 running/failed seasons; the queue expects 140 files and is still in progress.
- A fresh post-PR #509 authenticated Android scan is still required to measure actual updated history coverage and check new daily/minute quota diagnostics. Do not claim a coverage increase before that scan.
- GLOBAL remains analysis-only; no odds, EV, coupon, bankroll or settlement changes.
- Checkpoint: `docs/checkpoints/CP-GLOBAL-API-FOOTBALL-HISTORY-BATCH-2026-12-23.md`.


## Current verified update — GLOBAL shared history + worldwide archive (2026-12-23)

- User's Android screenshot showed 53 world fixtures / 49 pre-match fixtures but only 6 with sufficient history. Root cause: GLOBAL explicitly skipped the shared D1 archive and relied on owner-scoped results; the main Poisson path also omitted exact target-competition scoping.
- PR #505 merged: https://github.com/damianwalus3-jpg/moneyball-global/pull/505; merge commit `bc0668b128490eeb1ce0b7d9f36dd13e27c25c84`. GLOBAL reads the shared provider-verified archive under `GLOBAL_ARCHIVE` provenance; exact team, country and target competition matching is enforced. Generic World/continental history is limited to explicitly approved senior men's continental cups. Main Poisson path now passes the exact competition.
- The OpenFootball importer contains worldwide JSON + Football.TXT sources (Argentina, Brazil, China, Colombia, Japan, MLS, Libertadores, Turkey, Mexico, Australia, Morocco, Algeria, Nigeria, South Africa, Saudi Arabia, Israel, Costa Rica) and accepts both JSON score-pair variants and Football.TXT results. Egypt has since been explicitly removed from the active GLOBAL source manifest and eligibility scope. Dataset cursor is `openfootball_global_archive_v3`.
- PR #505 CI #51308644902 SUCCESS; deploy #51309230764 SUCCESS.
- PR #507 merged: https://github.com/damianwalus3-jpg/moneyball-global/pull/507; merge commit / current main commit `bdf1534b9ffafa71ddd623a32e430b605c09a700`. It adds public read-only aggregate OpenFootball import telemetry to `/api/d1/health`, without exposing user data or secrets.
- PR #507 CI #51319358319 SUCCESS: 96/96 test files, 1152/1152 tests, TypeScript, build, Cron handler and Wrangler dry-run all passed. Cloudflare deploy #51319358320 SUCCESS. Worker version `386b54ae-aefe-474d-a9ff-ae4cb94fabaf`.
- Production D1: main, predictions_a, predictions_b and odds each ready at 17/17 migrations; no missing tables.
- Live production archive snapshot: importer enabled/active; queue expects 68 files; 9 worldwide league-seasons complete, 0 running, 0 failed; 2,080 fixtures and 2,080 completed results imported; cursor at `middle-east/saudi-arabia/2024-25_sa1.txt`; last import `2026-12-23T11:10:40.121Z`.
- The archive queue is intentionally bounded to three files per scheduled run (`10,25,40,55 * * * *`). This snapshot is partial, not 68/68 complete. Subsequent scheduled runs continue processing.
- Remaining: fresh authenticated Android GLOBAL scan is still required to measure how many current fixtures gain adequate history. Assistant did not access the user's Android session or trigger a user-owned scan. GLOBAL Beta remains analysis-only; coupon generation/odds/EV/settlement are not enabled for GLOBAL.
- Checkpoint: `docs/checkpoints/CP-GLOBAL-HISTORY-AND-WORLD-ARCHIVE-2026-12-23.md`.


## Current verified update — PR #143: full history diagnostics and shard prediction ordering (2026-12-17)

### Merged and deployed
- PR #143: https://github.com/damianwalus3-jpg/moneyball-global/pull/143 — MERGED.
- Main commit: `7233eba7f3b9ef3181738acb559e882ee20a51f9`.
- PR-head CI run `50042215842`: SUCCESS; 36 test files, 243/243 tests passed, Deno shared-scope checks passed, TypeScript passed, production build passed, Wrangler D1 binding dry-run passed.
- Main CI run `50042475450`: SUCCESS.
- Cloudflare deployment run `50042475403`: SUCCESS. Worker version ID: `cadf6a2f-44a4-4d40-9385-b19f2fe6aabf`.
- Post-deploy health: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`. Main, predictions A, predictions B and odds databases are each ready with 7/7 migrations and no missing tables.
- Health still explicitly reports `production_cutover=false` and `user_data_migrated=false`. Do not describe the historic Supabase business-data migration/cutover as complete.
- Unrelated Vercel free-build-rate-limit status is not a production failure; Cloudflare is the production target.

### Root causes fixed in PR #143
- Browser history acquisition had a hard 80-team request ceiling and a conservative allocation that left many teams without history even when API-Football Pro quota was available.
- History collection could report `complete=true` after a provider request failed.
- The D1 scan response did not return the `history_sync` object expected by the app UI and TypeScript contract, so users could not see missing-team history counts and reasons.
- Match-page prediction rows from main/A/B were deduplicated before a global sort. An older main-database row could hide a newer prediction stored in a shard.

### Delivered behavior
- History request allocation now supports up to 200 team lookups per scan, paced at 220 ms, while reserving quota for odds pagination. Successful team lookups are cached locally for 12 hours; the next scan requests only missing teams.
- A failed history request is counted as an attempt, remains pending, reports its provider error, and cannot be labelled complete.
- The scan response and durable scan notes now include total/requested/pending teams, cache count, received history fixtures, verified results saved, completion state and reason/error.
- The Matches screen displays these counts and offers continuation when history or odds pages remain.
- Match-page predictions from all three D1 databases are globally ordered newest-first before duplicate selections are removed.
- No probability threshold, EV threshold, history evidence threshold, odds freshness rule, bookmaker-source requirement or coupon eligibility rule was weakened. No fake odds or probabilities were added.

### Remaining required operational verification
- A fresh user-initiated scan from the authenticated Android browser at `/mecze` is still required to prove live daily fixture counts, per-team history coverage, current odds returned by any supported bookmaker, saved prediction count, rejection reasons and coupon eligibility.
- The API-Football key remains in the user's phone browser localStorage. Never request it in chat or move it into repository code.
- A successful code deployment does not mean every fixture has enough historical results or a usable bookmaker quote. The app must show every eligible fixture and explain any missing evidence; it must not fabricate a prediction or force a coupon.
- If the report shows `teams_pending>0`, use the continuation action on `/mecze` to fetch the remaining uncached teams. If a team returns no qualifying finished results, its pick stays unavailable until sufficient verified history exists.

## Current verified update — Bwin BE OddsPapi cutover (2026-12-17)

### Screenshot diagnosis
- User's production Android scan: API-Football Pro active, 24/7500 daily requests used, 7,476 remaining.
- API-Football catalogue includes Bwin ID 6, Unibet ID 16 and Ladbrokes ID 10.
- All three event-level odds queries returned 0 events, one page each; scan had 4 European fixtures and 0 fresh Belgian bookmaker quotes.
- This is event-level bookmaker coverage, not API-Football quota exhaustion and not the partial 40k/219k historical archive import.

### Root cause and correction
- The D1 production scan used API-Football for both fixtures and odds. It did not use the pre-existing OddsPapi Bwin BE adapter in the Supabase Edge Function.
- The Supabase function endpoint returned HTTP 402 on 2026-12-17, so it was not a viable production execution path for the current app.
- The detailed OddsPapi v4 endpoint page for `/odds-by-tournaments` specifies plural `bookmakers`; the production request must use `bookmakers=bwin.be`. The earlier summary's singular-parameter claim was incorrect and is corrected by follow-up PR #125.
- Official Bwin BE coverage page: https://oddspapi.io/sportsbooks/bwin-be. Official API v4 docs: https://oddspapi.io/us/docs.
- PR #123: https://github.com/damianwalus3-jpg/moneyball-global/pull/123 — merged 2026-12-17 05:46 UTC. Merge commit: `77d596c5b0f6c1e2cb774f5d18325e5c63140657`.
- PR #123 adds Cloudflare-side OddsPapi import into the existing D1 scan, exact Bwin BE slug `bwin.be`, correct plural `bookmakers` endpoint parameter, European domestic-league filter, home/away + country + kickoff matching, active/suspended checks, mandatory real provider timestamp, six-hour freshness gate, supported market mapping and separate UI diagnostics.
- The new source is used for odds when Worker secret `ODDSPAPI_API_KEY` is configured. API-Football remains the fixture source. API-Football and OddsPapi diagnostics are reported separately.
- A durable D1 monthly request reservation limits OddsPapi to 225 calls/month, leaving 25 calls of the advertised 250-request free allowance. One scan reserves 3 calls; two daily scans are approximately 180 calls in a 30-day month.
- PR #123 CI: 32 test files, 218/218 tests PASS, Deno checks PASS, TypeScript PASS, production build PASS, Wrangler D1 dry-run PASS.
- Follow-up PR #125 corrects the OddsPapi parameter based on the detailed v4 endpoint documentation: `/odds-by-tournaments` uses plural `bookmakers`. Do not use the singular parameter.
- Cloudflare deploy workflow `49986419904`: SUCCESS. Post-merge validation `49986419947`: SUCCESS.
- Live production health after deployment returned `ok=true`, `schema_ready=true`, API-Football key configured, all four D1 databases ready with 7/7 migrations and no missing tables.
- Health still explicitly reports `production_cutover=false` and `user_data_migrated=false`; do not claim historical business-data migration is complete.

### Required user-side secret setup before the first live OddsPapi scan
- Cloudflare Worker secret `ODDSPAPI_API_KEY` must be configured for Worker `moneyball-global`. Do not commit the key and do not paste it into ChatGPT.
- Cloudflare Dashboard → Workers & Pages → `moneyball-global` → Settings → Variables and Secrets → Add → Secret.
- Secret name: `ODDSPAPI_API_KEY`; value: the user's OddsPapi account API key. Save/deploy if prompted.
- The app's Matches screen now reports OddsPapi/Bwin BE separately, including provider fixtures, matched fixtures, fresh quotes, stale quotes, missing timestamps and request count.
- After adding the secret, run one scan from the authenticated phone app. Do not mark the source validated until the scan reports fresh Bwin BE quotes and actual quote rows in D1.
- No second app or database is needed; the existing UI, Poisson engine, coupon flow and D1 shards remain in place. A full rewrite would not fix provider coverage.

## Current verified update — target-bookmaker ID queries deployed (2026-12-17)

### Screenshot root cause confirmed
- The production scan shown by the user had 4 European matches, 12 predictions, 0 saved predictions with valid prices, 0 fresh bookmaker quotes and diagnostic `TARGET_BOOKMAKERS_NOT_OFFERED`.
- API-Football returned 119 fixtures; 4 survived the European domestic senior-men filter. Its odds endpoint returned 84 event rows over 9/9 pages. Three odds events matched eligible app matches by fixture ID.
- Those three actual event quote groups contained William Hill, Bet365, Marathonbet, BetVictor, Pinnacle and 1xBet. They did not contain Bwin, Ladbrokes, Unibet, Circus or betFIRST.
- The API-Football reference catalogue did contain Bwin (ID 6), Ladbrokes (ID 10) and Unibet (ID 16). Thus the immediate blocker was event-level bookmaker coverage, not missing fixture IDs or an absent reference catalogue.
- The 40,000/219,022 imported rows belong to an old, separate historical D1 `provider_odds` archive. The live mobile scan obtains fixtures and prices directly from API-Football in the browser; it does not use this old archive for the current day's odds. The historical import was paused because the remaining rows are stale and is not the fix for live quote availability. Do not resume that backfill to solve this issue.

### PR #120 — merged, CI passed, Cloudflare production deploy passed
- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/120
- Merge commit: `8ca7e3d4e4435dabcdc297a8444fd934cf83b91c`.
- Feature head commit: `3f76b19697ca9e0564ce3cb80b6c68151e8cf49a`.
- Moneyball validate workflow `49981046471`: SUCCESS. Deno checks, 210/210 tests, TypeScript, production build and Wrangler D1 binding dry-run all passed.
- Cloudflare deploy workflow `49981046372`: SUCCESS. Worker `moneyball-global` deployed; upload succeeded and bindings resolved for `moneyball-global-db`, `moneyball-predictions-a-db`, `moneyball-predictions-b-db`, and `moneyball-provider-odds-db`.
- The production endpoint `https://moneyball-global.damianwalus3.workers.dev/api/d1/health` was fetched after deployment and returned `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, and `api_football_key_configured=true`. Each of the four D1 databases was ready with 7/7 migrations and no missing tables.
- The same health response explicitly reports `production_cutover=false` and `user_data_migrated=false`. Do not describe the old Supabase business-data migration/cutover as complete.
- Vercel deployment checks still fail from the provider's daily free-build limit. Vercel is not the production target; Cloudflare production deployment above succeeded.

### What PR #120 changed
- The browser scan reads API-Football `/status` and safely forwards only plan, active-subscription state and daily/minute quota counters. Account email/name are not persisted or sent to MONEYBALL.
- It resolves bookmaker IDs from `/odds/bookmakers` and queries only the target operators by explicit ID using `/odds?date=...&bookmaker={id}`; unrelated brands are no longer fetched just to be discarded.
- Per-bookmaker query state, fixture/page counts, and season-specific `seasons[].coverage.odds` are returned to the Matches screen.
- The UI clearly warns that a generic brand/ID such as Bwin is not proof that the returned quote came from a Belgian `.be` jurisdiction.
- The existing 6-hour prematch freshness gate, market mapping, approval thresholds and no-fabricated-quotes policy remain unchanged.
- The project already contains an OddsPapi `bwin.be` adapter in the Supabase Edge Function. The live function returned HTTP 402 (`exceed_egress_quota`) when accessed on 2026-12-17; this integration is not currently a production fallback. Do not invent a working key or claim it is active.

### Remaining live validation
- A new real browser scan using the user's locally stored API-Football key is still required. It must not be requested or copied into chat. The key stays in the user's phone browser storage.
- The new scan must show the exact outcomes for Bwin ID 6, Unibet ID 16 and Ladbrokes ID 10, plus the actual plan and remaining quota. Only then can we tell whether the user's package returns quotes for these operators on today's fixtures.
- API-Football's generic bookmaker catalogue has no verified Belgian `.be` domain indicator; do not approve a quote as Belgian-licensed solely from the brand name.
- PR #121: https://github.com/damianwalus3-jpg/moneyball-global/pull/121 — MERGED on 2026-12-17 at 05:13 UTC. Merge/deployed main commit: `0e76331a84f0dc6adb3f50754777ae02261ab1a9`.
- PR #121 Moneyball CI run `49981723789`: SUCCESS; 31 test files and 212/212 tests PASS, TypeScript PASS, production build PASS, Wrangler D1 dry-run PASS.
- Post-merge validation workflow `49981885739`: SUCCESS. Cloudflare production deploy workflow `49981885674`: SUCCESS.
- The production health endpoint was fetched again after PR #121 deployment and returned `ok=true`, `schema_ready=true`, `api_football_key_configured=true`; main, predictions A, predictions B and odds databases each returned ready with 7/7 migrations and no missing tables. The response still explicitly states `production_cutover=false` and `user_data_migrated=false`.
- PR #121 now subtracts an API-Football bookmaker-catalogue refresh from the remaining daily and per-minute budget before target bookmaker odds queries. If no quota is confirmed, the catalogue is not refreshed and odds requests fail closed. Regression tests cover 0, 1 and 2 remaining calls. This logic is live in Cloudflare production.
- Remaining user-side step: run one fresh scan from the authenticated MONEYBALL phone app (the API key is stored only in the phone browser) and inspect exact query results for Bwin ID 6, Unibet ID 16 and Ladbrokes ID 10. Never ask the user to paste the key into chat.
- Do not change the historical 40,000-row archive, saved predictions, coupons, coupon legs or bankroll entries to address current bookmaker coverage.

## Current verified update — bookmaker discovery and odds freshness (2026-12-17)

### Screenshot and root cause
- The user's production Matches screen showed a completed scan with 4 matches, 12 predictions, 0 approved picks, 0 fresh Belgian quotes and diagnostic `NO_BELGIAN_BOOKMAKER`.
- Fixture discovery was already reaching the model; the immediate blocker was the odds/bookmaker coverage path, not the European league filter.
- The previous importer checked the provider's `update` timestamp and skipped rows older than six hours before recording which bookmakers the odds response contained. This could incorrectly present stale odds as “no Belgian bookmaker”.
- Bookmaker matching also depended only on display-name substrings and did not use API-Football's stable bookmaker ID/reference catalogue.

### Merged fix and production verification
- PR #119: https://github.com/damianwalus3-jpg/moneyball-global/pull/119
- Merge commit: `00f1c1fd4c4ebf2c2db76fe1697ebb12f9bde66b`.
- The browser scan now requests `/odds/bookmakers` only when the daily odds response contains no recognised target operator label. It caches the full reference catalogue for 24 hours and may use a validated cache up to seven days old when the endpoint is rate-limited; stale-cache use is visible in the diagnostic output.
- Compact odds rows preserve the bookmaker ID. The server resolves IDs to canonical names before matching operator aliases.
- The importer now records bookmaker groups and observed names before freshness rejection. It distinguishes missing, future and older-than-six-hour provider update timestamps, absent bookmaker groups, catalogue unavailability, missing target brands in the catalogue, brands not offered for the actual fixtures, and unsupported markets.
- The six-hour pre-match freshness guard remains unchanged. Stale, future or missing-timestamp quotes are never imported as current; model EV/probability thresholds are not reduced; no fake odds or market-line coercion is allowed.
- Main-branch Moneyball CI run `49977495863` succeeded: 31 test files, 209/209 tests, Deno checks, TypeScript, build and Wrangler dry-run all passed.
- Cloudflare production deploy run `49977495953` succeeded. Worker version: `796a369b-75be-437b-8402-96b3be330e22`.
- Post-deploy `/api/d1/health` returned `ok=true`. Four D1 databases (main, predictions A, predictions B and odds) were ready, each with 7/7 migrations and no missing tables.
- The health response still states `production_cutover=false` and `user_data_migrated=false`; do not describe the D1 shard setup as a completed migration of all historical business data or change Supabase's recorded source-of-truth status based on this scanner release alone.

### Remaining live validation
- The production update has not yet been followed by a new real browser scan using the user's locally stored API-Football key.
- The next user-side check is one scan from the production Matches page. Do not request the key in chat or run repeated scans.
- Use the resulting diagnostic to decide the next action: stale target-bookmaker prices, no bookmaker groups for the returned fixtures, missing operator catalogue, unsupported regional aliases, or unsupported market mapping. Only a fresh confirmed pre-match quote may become coupon-eligible.
- A successful code deployment and D1 health response do not prove that API-Football provides Belgian-licensed prices for every European fixture; provider coverage must be demonstrated by the next real response.


This file is the continuity ledger for maintenance work. Read it before changing the same area again. Do not repeat completed diagnostics or overwrite working changes without checking the latest commit and live deployment.

## Production architecture — do not change

- Repository: `damianwalus3-jpg/moneyball-global`
- Default branch: `main`
- Production frontend: existing Cloudflare Worker `moneyball-global`
- Public URL: https://moneyball-global.damianwalus3.workers.dev
- Auth/data source of truth: existing Supabase project `gzgeklcukrclgwbsmbsp`
- Keep this Worker and Supabase project. Do not create another app, migrate to Vercel, or replace the database.
- User requires one shared online database and one app interface; no need to visit Supabase separately for ordinary use.
- Do not delete or rewrite existing matches, predictions, coupons, coupon legs, results, or bankroll transactions.
- Fixed analytical stake is €4. This is virtual tracking, not real-money bet placement.
- Keep all existing market, scan, result settlement, coupon and finance rules.

## Confirmed completed work

### Existing architecture and database
- Supabase Postgres schema and owner-scoped RLS are active.
- Existing RPCs include `moneyball_dashboard_summary`, `moneyball_dashboard_selected_picks`, and `moneyball_coupon_finance_summary`.
- Dashboard reads use scoped RPCs rather than downloading full prediction history.
- Coupon finance summary includes all-history totals and type breakdown.
- Result auto-settlement, coupon settlement, fixed €4 stake rules, three-leg coupon validation, and single coupon bankroll transaction protections have existing migrations.
- Overlapping prediction cron was paused in migration `20261115195133_pause_overlapping_prediction_cron`.
- Existing prediction index: `moneyball_predictions_owner_id_id_idx(owner_id, id)`; it was verified present in production.
- Existing coupon/match indexes were inspected; no speculative schema change was applied.

### Prediction-history timeout investigation (2026-11-16)
- The reported error was PostgreSQL statement timeout on REST reads from `public.predictions`, surfaced as `canceling statement due to statement timeout`.
- Production logs showed 1,000-row UUID-shard requests taking about 18.4–22.7 seconds and returning HTTP 500 for some shards. Other shards completed in 6–16 seconds.
- The table already has the owner/id index. A live `EXPLAIN ANALYZE` under the authenticated role for the same owner-scoped keyset query with LIMIT 250 used `moneyball_predictions_owner_id_id_idx`, returned 250 rows in about 6.3 ms, and read 254 shared buffers. This establishes that small indexed pages are fast; the expensive 1,000-row shard reads were the timeout trigger.
- Commit `49626cda999e6be5f2f926bc3645a2e93f257ff6`: changed page size from 1,000 to 250 and raw table cache TTL from 45 seconds to 120 seconds.
- Commit `3f4fe9300aada55c850c1e400a49d6debe949f68`: removed `predictions` from 30-second live full-table refresh; predictions now use a 120-second stale time and no interval refetch. Explicit invalidation after mutations remains.
- Both changes were fetched back from GitHub main and verified present in source.
- Commit `9149b09085903077615ca33b1b1f9729179dddf7`: bounded concurrent UUID-range reads to at most two ranges at a time and added automatic retry for PostgreSQL `57014` / statement-timeout errors by halving the page size down to 50, resuming from the exact same keyset cursor. This avoids retrying the whole history and prevents skipping/duplicating rows.
- Commit `7716a8f9049d51177fd5322db91476969944660a`: added an explicit null-page guard to the adaptive pagination loop.
- The current implementation still reads all prediction rows across four UUID partitions for several legacy screens. This is a remaining architectural load issue; do not describe the permanent fix as complete until those screens use scoped/paginated reads and the live Worker is verified.

## Deployment state — explicitly not complete yet
- Public Worker homepage was checked and responds with HTTP-accessible MONEYBALL GLOBAL 2.0 content. Its `/panel` route correctly requires login.
- A GitHub commit does not prove production deployment.
- The GitHub status for commit `3f4fe9300aada55c850c1e400a49d6debe949f68` showed Vercel failure due build-rate-limit. Vercel is not the production target; README specifies Cloudflare Worker.
- Browser profile `Cloudflare MONEYBALL deployment` exists but has no recorded Cloudflare sign-in. Do not attempt authenticated Cloudflare dashboard actions until the user confirms the profile is already signed in or signs in through the profile setup flow.
- No successful Cloudflare deployment of the two 2026-11-16 commits has been confirmed.

## Required next steps — do these once, then update this ledger
1. Continue the durable fix: stop full-table prediction reads on the history, results, coupon, match, prediction, statistics and settlement views. Use scoped queries/RPCs and cursor pagination; retain complete historical data and finance totals. Ensure coupon-leg lookups fetch only referenced prediction IDs where possible.
2. Keep queries owner-scoped under RLS. Never put service-role secrets in browser code.
3. Run typecheck, unit tests and production build using the repo's Bun scripts from README; inspect failures rather than bypassing them.
4. Deploy to the existing Cloudflare Worker `moneyball-global`, not Vercel.
5. Verify the exact production build by checking the Worker deployment and authenticated app routes; test History, Matches, Coupons, Results, Statistics, €4 settlement and net profit/loss.
6. Check fresh Supabase logs after deployment. Require zero prediction-table statement-timeout errors during navigation and verify normal response latency across repeated visits.
7. Run TypeScript/build checks before deployment; the 2026-11-16 adaptive pagination commits have not yet had a confirmed CI/build result.
8. Only then mark the fix complete here. Record every commit, migration, test, deployment version and measured result so later sessions do not repeat work.

## User's operating constraints
- Work directly on the existing app; no rebuild from scratch.
- Preserve all previously implemented functions and historical data.
- Avoid asking the user to repeat project decisions already recorded.
- Do not claim a fix is deployed or permanent based only on a GitHub commit.
- Do not circle back to completed diagnostics; consult this file and the latest source first.


## External benchmark review — Scorevance (2026-11-16)

Scorevance was selected as a product/UX and prediction-quality benchmark. Its public Google Play listing describes pre-match 1X2 probabilities, O2.5, BTTS, U3.5, confidence bands, explanations, last-five form, H2H, confirmed lineups, injuries/suspensions, xG, market-odds calibration, and live re-rating. Its public accuracy page says it scores only pre-match forecasts, one forecast per match, after verified final results, and reports hit rate alongside Brier score and sample sizes. Its figures are self-reported and not independently audited; do not treat them as guaranteed future betting performance.

Reference URLs:
- Google Play: https://play.google.com/store/apps/details?id=co.uk.tobistech.Scorevance
- Methodology/accuracy: https://scorevance.tobistech.co.uk/accuracy

### MONEYBALL comparison from current source review
- Already present: 1X2 model, Double Chance derived from 1X2, separate Poisson goals model, historical xG when eligible coverage exists, explicit missing-data reporting, prediction rationale, fixed €4 virtual stake, coupon settlement, and binary Brier/Log Loss diagnostics.
- Important gap: README confirms ESPN roster data is not a confirmed matchday lineup; confirmed starting XIs and injuries cannot be assumed available. Keep them explicitly unavailable unless a trustworthy feed actually supplies them.
- Important calibration gap: current UI's Brier/Log Loss diagnostics are binary per selected event, not a full three-class 1X2 Brier score. Add multiclass 1X2 calibration and reliability buckets before claiming comparable model calibration.
- Important confidence gap: the current 0–100 data coverage score is a coverage heuristic, not probability confidence. Do not label it as confidence or use it as a substitute for calibrated probability.
- Important UX gap: predictions should be clearly separated into upcoming/pre-match, live, and finished/settled; only upcoming matches may enter pre-match coupons. Show kickoff time and data freshness.
- Important performance gap: legacy screens and coupon joins still trigger full prediction-history reads; continue scoped queries and keyset pagination before claiming navigation performance is fixed.

### Implementation order
1. Preserve the existing MONEYBALL engine and database. Do not copy Scorevance code, scrape private endpoints, or depend on an undocumented API.
2. Add full multiclass 1X2 Brier score, log loss, calibration buckets/reliability reporting, with verified settled pre-match samples and sample-size warnings.
3. Separate true model confidence from data coverage; do not create confidence labels from the coverage heuristic.
4. Make the pre-match feed date-scoped and exclude live/finished/postponed matches from coupon candidate selection.
5. Add confirmed lineup/injury inputs only if a reliable accessible source exists; otherwise show unavailable and explain the limitation.
6. Continue the pending scoped-query performance work, run tests/build, deploy to the existing Cloudflare Worker, and verify production end-to-end before marking complete.


## Implementation started — Scorevance-inspired quality and correctness changes (2026-11-16)

Changes committed to `main`:
- `56b8a105c4f03351d7eb0e046a9df152c8b05416` — added `multiclass1X2Quality`: full three-class Brier and Log Loss, accepting only complete 1/X/2 triplets for the same match, all three verified and settled, exactly one winning class, and probability sum within 1 percentage point of 100. Incomplete/contradictory rows are excluded.
- `67c11203302e57c3e656aeb9f11868b97f09fca5` — added unit tests for correct scoring, incomplete/unverified/contradictory/non-normalized samples, and market isolation.
- `4682c3cecfa0e3e0002c45f5540b73b2ef131a0a` — added a dedicated full multiclass 1X2 score panel to Statistics; the existing per-selection binary diagnostics remain clearly separate.
- `32d096db294c29908357f802af81b4bb05ea09c5` — stopped writing data-coverage percentage into the `confidence` field in the prediction Edge Function. Until a reproducible out-of-sample calibration supports confidence bands, this field is now null; data coverage remains separately recorded.

Validation and deployment status:
- Changes are committed and source has been written to GitHub main.
- No successful GitHub Actions run is visible for the latest commit in the available workflow/status lookup. The only reported commit status is the existing Vercel build-rate-limit failure; Vercel is not the production host. Therefore tests, typecheck and production build are NOT yet confirmed.
- No Cloudflare or Supabase Edge Function deployment has been confirmed for these changes. The existing Cloudflare deployment profile has no saved Cloudflare sign-in, so authenticated deployment cannot safely proceed until the user signs in through the browser profile setup. Do not claim production has these changes.
- Next: validate the implementation with CI/build, then deploy the frontend to Worker `moneyball-global` and the changed `moneyball-predict` function to the existing Supabase project using the authorized deployment route; finally verify both production surfaces and the Statistics screen.
- Remaining planned work: scoped prediction reads and fast navigation; explicit pre-match/LIVE/finished presentation; reliable confirmed-lineup/injury sources only when genuinely available; broader end-to-end test of €4 settlement and bankroll P/L. No historical rows were deleted or rewritten.


### Additional performance change
- `0c97b308ff6e98589686782b5377c6b444f6d53a` — added a strict undefined guard for the winning 1X2 class under TypeScript `noUncheckedIndexedAccess`.
- `93a1f3d678042893791d2655bff6fae431e4cd6a` — coupon-leg, coupon and odds-snapshot joins now fetch only prediction IDs referenced by those rows (owner-scoped, batched in groups of 100) instead of downloading the entire predictions table for each join. This reduces redundant full-history reads but does NOT yet eliminate full-history reads from legacy pages that call `useTable("predictions")`.
- A fresh GitHub code search identified remaining full-table consumers: History, Results, Coupons, Statistics, Matches, PredictionsView and SettleMatchDialog; the scan import path also reads all predictions for deduplication. These remain the next performance workstream and must be converted to scoped/paginated access without losing the full historical record.
- The repository CI workflow is configured on pushes to main to run Bun tests, Deno Edge Function type checks, TypeScript and production build. The available status endpoint still reports only the Vercel build-rate-limit failure and no successful GitHub Actions run; validation remains unconfirmed.


## Production deployment and CI confirmation — 2026-11-16

- Latest source commit included in the release: `9af04a671986338d03e103ee3713813d5d296c24`.
- GitHub Actions Moneyball CI run `#688` for that commit completed the full validation sequence successfully: Supabase Edge Function Deno checks, Bun tests, TypeScript type-check and production build. The immediately preceding commit's run `#687` also completed all test/typecheck/build steps successfully.
- Cloudflare production deployment workflow run `#291` for commit `9af04a6` completed successfully. The job shows tests, typecheck, Cloudflare build and `Deploy to Cloudflare Workers` all succeeded.
- Production Worker checked after deployment: https://moneyball-global.damianwalus3.workers.dev/ — responds with the MONEYBALL GLOBAL 2.0 application page and existing €4 analytical stake description.
- Supabase Edge Function `moneyball-predict` was deployed directly to project `gzgeklcukrclgwbsmbsp`, version `210`, status ACTIVE, `verify_jwt=true`. This deploy includes the correction that keeps data coverage separate from confidence. Function source checksum reported by Supabase: `40b2e6419048a4e85c1cd430b5b306fb451dd7ab89f2e73969af1fbfa9ee9c7a`.
- The new full multiclass 1X2 Brier/Log Loss implementation and tests passed CI (45 tests passed in the successful validation run before the last small DB join change; the latest CI run for commit 9af04a6 also completed all test/typecheck/build steps successfully).
- Remaining verification limitation: public Worker homepage is verified, but the authenticated Statistics page and the full user journey (login, history, coupons, results, €4 P/L) have not yet been exercised with the user's signed-in session. Do not mark end-to-end verification complete until those screens are checked in an authenticated session.
- Remaining performance work: legacy pages still invoke `useTable("predictions")` and fetch full history. The coupon/odds joins are now ID-scoped, but full-history consumers in History, Results, Coupons, Statistics, Matches, PredictionsView, SettleMatchDialog and scan import still need a scoped/paginated refactor. This is not yet a claim that every menu is fast.


## Odds-source audit and recovery plan — 2026-11-16

User reports losing valid predictions because bookmaker prices cannot be confirmed. Treat this as an odds-coverage/matching problem, not a reason to weaken model thresholds or fabricate prices.

### Existing live infrastructure
- Active Supabase Edge Function `moneyball-movi-odds-sync`, version 6, reads today's Brussels-local matches, matches them to the MoviOdds soccer catalog, requests fixture snapshots and stores quotes in `provider_odds`.
- Its deployed code is MoviOdds / bet365 only. It maps 1X2, Double Chance, BTTS and goal totals; suspended/invalid prices are excluded. It only covers fixtures present in both catalogs and markets currently priced by bet365.
- It expects secret `MOVIODDS_API_KEY`. The GET health response reports whether the key is configured. Key state and recent successful sync metrics were NOT verified in this audit.
- Other active odds-related Edge Functions exist: `api-football-sync`, `bwin-odds-probe`, `kambi-odds-probe`. Inspect their deployed code and actual quote coverage before creating another adapter. Some deployed probe sources are not present at the checked paths in GitHub; Supabase deployed source is authoritative until reconciled into the repo.

### External provider comparison
- OddFeeds claims 60+ bookmakers, full football, pre-match/in-play, 1–3 second push, opening/movement/closing prices and free trial. Public price: €500 per bookmaker feed/month, €250 setup/feed, minimum 5 feeds; pre-match and in-play are separate feeds. Technically strong but too expensive for current needs unless free trial proves value and user later approves cost. https://oddfeeds.com/
- API-Football/API-Sports documents pre-match odds 1–14 days before kickoff, 3-hour updates, 7-day odds history, with availability varying by league/fixture/bookmaker. Potential supplementary feed, not sole final-price validator. https://www.api-football.com/documentation-v3
- The Odds API is a candidate aggregator for a controlled test, but exact availability for Belgian-licensed Bwin BE, Unibet BE, Ladbrokes BE, Circus and betFIRST must be proven on real fixtures. Global bookmaker presence does not prove Belgian jurisdiction availability. https://the-odds-api.com/
- betspread's own developer portal currently states 0 product-verified bookmakers across REST/live while sources remain under review; do not use in production yet. https://betspread.io/docs
- ParlayAPI publishes a Unibet (BE) feed/coverage page; useful candidate for a narrow Belgian fallback, but event-level coverage must be tested before integration. https://api.parlay-api.com/books/unibet_be
- Scorevance is a prediction app benchmark, not a verified odds-feed provider.

### Decision and implementation rules
1. Keep MoviOdds/bet365 as existing source; verify key configuration, latest sync, matched-fixture ratio, saved quotes, freshness and errors first.
2. Inspect existing Bwin, Kambi and API-Football deployed probes before coding a new provider. Reconcile useful deployed source into GitHub and test it.
3. Compare The Odds API and/or ParlayAPI against a fixed sample of real MONEYBALL fixtures from Belgium's top two tiers and major European leagues. Measure fixture match rate, market match rate, Belgian-bookmaker match rate, freshness, suspended/stale rates and failures.
4. Prioritize directly confirmed Belgian bookmaker quotes. If only another jurisdiction's quote exists, label it reference-market only, never as a Belgian price.
5. Never delete/hide a model prediction just because an odds provider lacks a quote. Keep it visible with odds status `MISSING`, `STALE`, `SUSPENDED` or `CONFIRMED`; coupon eligibility can still require a fresh confirmed quote.
6. Store provider, bookmaker, decimal price, market/outcome, source timestamp, retrieval timestamp, fixture-match confidence and freshness. Deduplicate by canonical match + provider + bookmaker + market + outcome and retain history for audit.
7. Refresh prices on a sensible cadence (e.g. 15 minutes, then more frequently near kickoff if provider limits permit); always fetch a fresh quote before coupon-ready status. Reject stale/suspended prices.
8. No paid subscription or new phone app is authorized by this audit. Do not add a paid dependency or ask the user to install an app until coverage and cost are measured.

### Still outstanding
- No new odds-source code has been committed or deployed in this audit.
- MoviOdds key configuration, live sync metrics, actual quote coverage, and Bwin/Kambi/API-Football deployed implementations remain unverified.
- Next: inspect Supabase logs and deployed source, then run fixture-level coverage comparison before selecting a secondary feed.


### Production log findings from the same audit
- Supabase logs show `moneyball-movi-odds-sync` is being called automatically, not merely sitting idle.
- In the last 24h log window, the function had multiple POST HTTP 200 syncs (some taking about 12–74 seconds, one up to ~107 seconds) and repeated POST HTTP 500 failures (roughly 1–5 seconds). There were also GET health checks returning 200.
- This confirms the current single-provider sync is intermittent and slow; it is a concrete likely contributor to missing/unconfirmed prices. The log query did not expose the JSON response body for each failed POST, so the precise 500 cause is not yet proven. Do not guess whether it is auth, MoviOdds, catalog, or database until inspecting invocation response/diagnostic logs.
- Next fix should make the sync resilient and observable: per-match errors instead of failing the entire run, bounded batches/timeouts, and a persisted sync summary with counts for app matches, matched fixtures, snapshot successes, saved quotes, stale/suspended quotes, and provider errors. Add an independent fallback source only after the current failure mode and actual fixture coverage are measured.


### Deeper production audit — 2026-11-16 (continued)
- Supabase public health GET for `moneyball-movi-odds-sync` returned `key_configured:false`.
- Direct no-credential probes of MoviOdds `/catalog?sport=soccer`, `/snapshot?fi=202407630`, and documented `/odds?sport=soccer&groups=40` returned HTTP 401 in the probe environment. Therefore the active sync currently cannot access the feed without a valid credential; do not rely on the documentation's generic mention of optional keys as proof of anonymous endpoint access.
- Production DB inventory: `provider_odds` has 219,022 rows, all MoviOdds/bet365, across 286 matches; newest quote is 2026-11-16 02:11:13 UTC. The latest stored quotes are now old and cannot be presented as current.
- `odds_snapshots`, which the existing UI/schema adapter reads, has only 8 rows, newest 2026-11-13 07:15 UTC. This is a major storage/UI integration gap: the main provider feed is stored in `provider_odds`, while legacy screens still query `odds_snapshots`.
- On 2026-11-16, there were 284 pending predictions for today's fixtures; 110 had a non-null prediction-level odds value and 174 had no odds. This is not proof all 174 can be priced: the current provider quote sample is stale.
- Across the full history, a SQL join on match + mapped market + mapped selection finds 5,115 provider quote / prediction pairs, demonstrating that mapping exists for some selections. However, a 6-hour freshness filter found zero pairs at audit time. Freshness is therefore a hard blocker even where historic matching worked.
- Current provider quote mapping has 1X2 and Double Chance mappings, plus GOALS mappings. Some provider goal lines are Asian quarter/whole lines (e.g. OVER_2.25, OVER_2.75) and do not map to the app's discrete selections; do not coerce those into a different market line.
- Existing MoviOdds code sends requests even when key is empty, then fails upstream; the function does not stop early with an actionable configuration error. Add explicit configuration diagnostics and per-match error reporting when repairing it.
- The deployed Bwin and Kambi probe functions are stubs returning HTTP 404. API-Football sync is a fixture/results importer, not an odds provider.

### Current provider decision
- Keep MoviOdds/bet365 as a potential primary source only after a valid credential is configured and live quote freshness is proven. Its current production feed is not healthy.
- The Odds API is a credible second-source candidate: its public Belgian Pro League page says current/upcoming odds are included even on the free usage plan, with 1X2/handicap/over-under markets. Actual bookmaker list and other league coverage still require key-backed event-level validation. https://the-odds-api.com/sports/belgium-pro-league-odds.html
- ParlayAPI's Unibet BE public coverage page shows Belgian first division with moneyline and h2h, but its EU regions page explicitly lists some bookmakers as unavailable/not integrated; it does not establish broad Belgian market coverage or 1X2 draw/Double Chance/BTTS support. Treat as narrow candidate only. https://api.parlay-api.com/books/unibet_be and https://api.parlay-api.com/regions
- MoviOdds documentation currently advertises a free key and describes a key as optional on some endpoints, but live unauthenticated probes in this environment returned HTTP 401. Operational behavior takes precedence over marketing/docs until tested with a valid key. https://moviodds.com/doc
- No provider was newly integrated and no odds data was overwritten. No current price should be inferred from the old 219k rows.

### Next required engineering work
1. Reconcile data model: expose provider_odds to the application via a typed read adapter/query or a safe DB view/RPC; do not simply copy all 219k rows into odds_snapshots.
2. Implement market/selection matching for prediction rows and choose the latest fresh, unsuspended quote. Store bookmaker/provider/source timestamps. Keep missing/stale status explicit and retain predictions regardless.
3. Add source freshness diagnostics and sync health counters; stop treating a 200 function response as proof that quote coverage is complete.
4. Restore a valid MoviOdds credential or choose a verified accessible source. For The Odds API, a user-managed API key is required for reliable event-level tests; do not request it in chat or store it in source code. Provide a secure Supabase secret configuration path only if the user chooses that provider.
5. After a fresh source is available, run a side-by-side test on the same current European fixtures and only then enable fallback selection / coupon-ready status.


### Live unauthenticated provider probe — 2026-11-16
- Public GET health response: `key_configured:false`.
- TinyFish direct HTTP probes without credentials returned HTTP 401 for MoviOdds `/catalog?sport=soccer`, `/snapshot?fi=202407630`, and `/odds?sport=soccer&groups=40`. Thus the current feed is inaccessible without a valid key in the tested production path. Do not claim the key is optional operationally just because documentation mentions keyless limits.
- MoviOdds published pricing page advertises a free $0 API key and paid tiers from $39/month; documentation says keys can be created from account page. This is a no-subscription route if user elects to restore access, but requires a credential stored securely as Supabase secret `MOVIODDS_API_KEY`. Never ask the user to paste it in chat. https://moviodds.com/pricing/ and https://moviodds.com/doc
- The Odds API's Belgian Pro League page explicitly says current/upcoming odds are covered and available on its free plan. This is the best candidate to test as a second provider, but a free API key and real event-level bookmaker/market response are still required. https://the-odds-api.com/sports/belgium-pro-league-odds.html
- ParlayAPI's Unibet BE page shows Belgium first-division soccer moneyline/h2h rows, while its regions page reports several other Belgian/European brands as unavailable/not integrated. It is not a broad all-market fallback. https://api.parlay-api.com/books/unibet_be and https://api.parlay-api.com/regions
- Corrected earlier preliminary assumption: MoviOdds key absence is confirmed by health response and tested endpoint 401s, but logs alone did not prove every historical POST 500 had the same root cause.

### Exact production coverage finding
- Latest quote time 2026-11-16 02:11:13 UTC; no provider_odds row is fresh within six hours at audit time.
- 284 predictions exist for today's fixtures; 110 have odds on the prediction record and 174 have null odds.
- 219,022 rows in provider_odds vs only 8 in odds_snapshots (the table the legacy app adapter currently reads). This strongly indicates the odds feed and app display/storage model are disconnected.
- A historical join of provider_odds to predictions by match_id + mapped_market + mapped_selection finds 5,115 pairs without a freshness restriction. Therefore there is existing recoverable historic mapping logic, but no currently fresh pair in the six-hour window.
- Latest DB queries were read-only; no production data was modified.


## Expanded production and provider audit — 2026-11-16 (continued)

### Live provider health checks
Unauthenticated GET health endpoints were checked directly against the deployed Supabase Edge Functions:
- `strikerapi-sync`: `configured:true`. The deployed implementation calls StrikerAPI `get_schedule` for eight hardcoded league keys (Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Champions League, Championship, Eredivisie). It requests `days:30`, not a Brussels-local single-day fixture list. It stores implied market probabilities and bookmaker metadata in `match_market_data`; it does not write canonical quote rows into `provider_odds` or `odds_snapshots`. Its sync can therefore expand the match set beyond the user's Europe/today/first-two-tiers constraints unless caller-side filters are enforced.
- `pitchapi-sync`: `configured:false`. Its code supports a 77-league enrichment workflow with last-five form, xG, H2H and lineups, but it cannot call the provider until `PITCHAPI_API_KEY` is configured. It has conservative team-name matching (score >=0.82 and >=0.08 separation) and cache TTLs; keep predicted lineups distinct from confirmed lineups.
- `moneyball-movi-odds-sync`: `key_configured:false`; MoviOdds/bet365 is not currently authenticated in production.
- `bwin-odds-probe` and `kambi-odds-probe`: deployed source is a static HTTP 404 handler. They are not usable odds integrations.
- `api-football-sync`: configured secret is not publicly exposed by health; deployed code requires `API_FOOTBALL_KEY`. It imports fixtures and results for a fixed set of 11 competition IDs. Its manual result path updates pending prediction rows directly and must not be used as a replacement for the canonical settlement pipeline unless coupon legs and bankroll transactions are also reconciled.

### Fresh database snapshot
At the time of the live query on 2026-11-16:
- `provider_odds`: 219,022 rows; 16,238 mapped to canonical market/selection; newest quote 2026-11-16 02:11:13.758 UTC; zero rows fresh within six hours.
- Provider/bookmaker split: all rows are MoviOdds / bet365. 136,774 prematch and 82,248 in-play rows; zero fresh within six hours in either phase.
- `odds_snapshots`: 8 rows; newest 2026-11-13 07:15:05 UTC; zero fresh within six hours.
- Current Brussels-local day prediction count: 252, with 142 rows having null odds.
- `provider_odds` has indexes on (match_id, market_name, captured_at DESC), provider_fixture_id and fresh non-suspended captured_at, so a freshness-filtered indexed read path is feasible. Do not bulk-copy the historical table into `odds_snapshots`.

### External product and source benchmark
- Scorevance publishes pre-match-only resolved forecasts, sample sizes, monthly and competition splits, Brier score and confidence-band calibration. Its public accuracy page reports publisher-self-reported results, not an independent audit. Use the transparency/reporting pattern, not its headline hit rate as a target or guarantee. https://scorevance.tobistech.co.uk/accuracy
- ScoreProb also publishes pre-kickoff prediction counts, a base-rate comparison, calibration error and Brier score. Its reported figures are self-published and must be treated as such. https://scoreprob.com/model-performance
- Footlab AI describes a bivariate Poisson goal model combining weighted form, Elo, lineups/absences, home advantage, context and market calibration. This is a useful design reference, not evidence that its claimed performance will transfer to MONEYBALL. https://footlab.ai/en/methodology
- Sofascore is useful for detailed match-level live stats and visualizations; FotMob for fast mobile match pages, lineups and xG in selected leagues; Flashscore for broad fixture/result coverage. These are corroboration/research websites, not approved scraping APIs. Respect terms and avoid undocumented/private endpoints.
- Understat and FBref are useful for historical advanced metrics in supported competitions; do not assume full coverage of lower leagues.
- FootballAPIs' October/November 2026 comparison lists API-Football, Sportmonks, Highlightly and others with differing free plans, league coverage and odds/lineup/xG availability. Its table is a third-party comparison, so confirm provider-specific plan details before relying on it. https://footballapis.com/compare/
- The Odds API's public page advertises a free tier of 500 credits/month, coverage of 100+ bookmakers, and EU bookmakers including Unibet, Pinnacle and Betfair. It does not establish that Belgian-licensed Bwin, Unibet BE, Ladbrokes BE, Circus or betFIRST prices are available for our specific fixtures. A live event-level test with a key is still required. https://the-odds-api.com/

### Engineering conclusions and next safe changes
1. The odds ingestion and UI schema are disconnected: sync writes `provider_odds`, while the typed app adapter currently exposes `odds_snapshots`. Build a read-only, owner-scoped, freshness-aware provider-odds adapter/RPC; do not duplicate the historical provider table.
2. Resolve provider quotes to predictions only by exact canonical match_id + mapped_market + mapped_selection; require unsuspended prematch quotes and an explicit freshness threshold. Never use a stale quote as current or use in-play prices for a prematch coupon.
3. Preserve every prediction if odds are absent. Add explicit MISSING / STALE / SUSPENDED / CONFIRMED quote status; coupon eligibility requires fresh confirmed odds but the model record stays visible.
4. The current StrikerAPI sync's 30-day schedule request is broader than the strict daily scope. Fix date filtering and league selection before it can be considered a compliant primary fixture import. Do not let it create fixtures outside today's Europe/Brussels date or outside the configured major + first/second-tier leagues.
5. Do not activate PitchAPI or a new odds vendor by inventing credentials. A provider key must be created by the user and entered as a Supabase Edge Function secret; never paste it into chat or browser code.
6. Do not use the current API-Football sync's direct prediction settlement as the authoritative settlement route without reconciling coupon legs and bankroll ledger. Prefer the existing canonical result/coupon settlement functions.
7. Next validation: use a fixed sample of actual today's eligible fixtures; measure provider fixture match rate, market/outcome match rate, bookmaker jurisdiction, quote age, suspended share, error rate and request/credit cost. Only then choose a secondary provider.
8. No production code or data was modified by this audit pass. The checks above were read-only; production remains in its previously recorded deployment state.


### Additional live-data audit — 2026-11-16 13:xx UTC
A follow-up read-only query shows the application does have fresh non-odds enrichment data:
- `match_market_data` source `MONEYBALL_PUBLIC_AGGREGATOR`: 1,858 rows, latest 2026-11-16 13:14:54 UTC, 9 within the last six hours.
- `FootyNomad`: 136 rows, latest 13:17:44 UTC, 9 within six hours.
- `StrikerAPI`: 57 rows, latest 2026-11-10 11:54:17 UTC, none within six hours.
- Recent sample payloads show the public aggregator is currently providing ESPN-derived last-five form and match statistics; it is not a current bookmaker price feed. FootyNomad rows likewise contain team form. Do not count these as odds or xG unless the actual payload field supports that interpretation.
- Brussels-local fixture status query: 25 scheduled, 3 live, 3 postponed for the current day at audit time. The current feed must not treat postponed or live matches as pre-match coupon candidates.

### Updated provider selection
- Keep FootyNomad as the canonical fixture/list source per project requirements, and use fresh public aggregator/ESPN-derived form as a corroborating enrichment source where the data is match-specific and timestamped.
- StrikerAPI is configured but its production match-market-data rows are stale since 2026-11-10; the sync code's 30-day schedule window and eight-league hardcoding also conflict with the app's strict daily/Europe/league-scope requirements. It should not be allowed to widen today's match list.
- PitchAPI's code is potentially useful for xG/H2H/lineup enrichment, but the production health endpoint explicitly reports no key. Do not label its data as active.
- MoviOdds is not authenticated; current odds rows are stale. The Odds API's free public tier is 500 credits/month and lists selected EU bookmakers (including Unibet, Pinnacle and Betfair), but Belgian bookmaker/jurisdiction coverage remains unverified. Do not integrate it as a Belgian price source without a real-fixture test.

### Audit ledger commit
- `42d529e1597195054a43f3c0d3b4b84d10ad581d` — expanded provider, source, and production findings recorded in this file. Documentation-only commit; no production code, migrations, or data were changed in that commit.


## Google Play and bookmaker odds-ingestion benchmark — 2026-11-16

### Apps reviewed (public Play Store descriptions)
- OddsMax (Google Play): advertises real-time comparison across 40+ bookmakers, multiple market types, accumulators and price-change updates. The listing does not disclose the upstream provider/API, bookmaker-by-bookmaker Belgian coverage, or a reproducible technical ingestion method. Treat it as a UX/product benchmark, not evidence of a reusable API. https://play.google.com/store/apps/details?id=com.oddsmax.app
- OddScore (Google Play): focuses on odds movement, implied-probability changes, consensus and gaps between bookmakers, with 1X2 and O/U depending on competition. Its listing does not identify its upstream feed. Useful benchmark for storing timestamped price history and displaying movement, not a source to scrape blindly. https://play.google.com/store/apps/details?id=io.oddscore.app
- BetSport AI (Google Play): listing describes five-bookmaker comparison for the same match/market, bookmaker margin calculation, line movement and multiple bet builder; free tier delayed, VIP real-time. It does not publish the underlying feed/API in the listing. Useful design benchmark: compare like-for-like markets, compute overround, show freshness and distinguish delayed from real-time. https://play.google.com/store/apps/details?id=com.betsportai.app
- PureStats (Google Play): describes fair odds vs model odds, closing-line value (CLV), ROI and forward-tested league expansion. Useful benchmark for CLV/ROI tracking and transparent validation; listing does not disclose an odds ingestion API. https://play.google.com/store/apps/details?id=com.purestats.app
- Odds Comparison (Google Play): generic all-bookmaker comparison listing; no upstream data method or Belgian bookmaker-level guarantees disclosed. https://play.google.com/store/apps/details?id=com.oddscompare.app
- Soccer Odds (Google Play): claims odds tracking from legal sportsbooks and alerts; provider/API is not disclosed in its public listing. https://play.google.com/store/apps/details?id=com.soccerodds.app

### Bookmaker / aggregator feed findings
- The Odds API V4 documents a normal server-side REST pull: discover sports, request `/v4/sports/{sport}/odds` with region and market, receive event/bookmaker/market/outcome price objects, poll according to the provider's update cadence and credit budget. This is the cleanest documented multi-bookmaker adapter candidate. https://the-odds-api.com/liveapi/guides/v4/
- Its currently published EU book list includes 1xBet, 888sport, Betfair Exchange, Betsson, BetVictor, Coolbet, Marathonbet, Matchbook, NordicBet, Pinnacle, Tipico, Unibet France/Netherlands/Sweden, William Hill and Winamax France/Germany. The list does NOT currently establish Belgian-licensed Bwin BE, Unibet BE, Ladbrokes BE, Circus or betFIRST availability. Do not silently substitute a different jurisdiction's bookmaker as a Belgian quote. https://the-odds-api.com/sports-odds-data/bookmaker-apis.html
- The Odds API says its odds endpoint is near-real-time, with documented maximum latency of 2 minutes pre-match and 40 seconds in-play. This must be treated as vendor-stated latency, not independently measured MONEYBALL latency. https://the-odds-api.com/sports-odds-data/bets-api
- API-Football official docs: pre-match odds are available 1–14 days before kickoff, refreshed every 3 hours, with 7-day history; availability varies by league, season, fixture and bookmaker. In-play odds refresh 5–60 seconds and are removed after matches finish. This is a possible complementary feed but too slow for a strict real-time best-price display and still requires an API key. https://www.api-football.com/documentation-v3
- bet365 does not publish a general public odds API; third-party relays such as MoviOdds are the supported practical pattern when properly licensed/authorized. Do not copy undocumented mobile-app/private bookmaker endpoints, bypass anti-bot controls, reuse app session tokens, or scrape logged-in accounts. Such methods are fragile, may violate terms, and cannot be treated as stable provider integrations. MoviOdds public comparison: https://moviodds.com/bet365-odds-api-providers/

### Reusable methods to adopt (not proprietary code or private endpoints)
1. Multi-bookmaker fan-out behind one server-side provider interface; no API keys in browser/mobile code.
2. Pull sports/competitions once and cache provider metadata; poll only eligible current-day fixtures, batch requests and respect quotas.
3. Normalize provider event identity by home/away, competition, gender and kickoff; require strict match confidence and prevent one provider fixture from binding to multiple app fixtures.
4. Normalize markets/outcomes into canonical keys (1X2, DC, BTTS, O/U with exact line); never merge different handicap lines or market types.
5. Persist every price observation with provider, bookmaker, region/jurisdiction, event ID, market/outcome, decimal price, source timestamp, retrieval timestamp, suspended/live flag and raw payload.
6. Maintain append-only history for line movement/CLV; update latest quote separately. Compute bookmaker overround only from a complete mutually exclusive market set, and remove vig before comparing fair probabilities.
7. UI must label quote freshness (live/delayed/stale/missing), provider and jurisdiction; never show a delayed/old quote as live.
8. Predictions remain recorded without odds. Coupon eligibility requires a fresh, unsuspended, pre-match price from an approved bookmaker/jurisdiction.
9. Health metrics: provider request success, quota/credits, fixture match rate, market mapping rate, quote age percentiles, bookmaker coverage and missing-price ratio.

### Decision and blocker
The best safe next technical candidate is a provider adapter for The Odds API, tested side-by-side against MoviOdds on the exact same current-day eligible fixtures. However, its published EU bookmaker list does not demonstrate Belgian licensed bookmaker coverage, and its endpoint requires an API key. The Play Store listings do not reveal their private data vendors or endpoint methods. No legitimate technical basis exists to clone their undisclosed internal scraper or API. We can reproduce the public, documented architecture and UX patterns instead.
No new odds provider was activated in this audit; no key was supplied and no real fixture-level authenticated test was possible. No new app code or production data was changed in this research pass.


## Provider-odds hardening deployment — 2026-11-16

### Implemented in production database
- Applied and recorded Supabase migration `20261116134409_harden_provider_odds_prediction_sync`.
- Hardened both active provider-odds trigger functions (`apply_provider_odds_to_matching_predictions` and legacy `apply_provider_odds_to_predictions`):
  - reconcile only exact owner + match + canonical market + canonical selection;
  - use only unsuspended prematch quotes with decimal odds > 1;
  - require captured_at within the last six hours and reject future timestamps beyond two minutes;
  - select the newest valid quote deterministically by captured_at, provider price timestamp, and row ID;
  - do not overwrite manually entered prices or Bwin-labelled prices;
  - mark automated quote metadata as CONFIRMED, STALE or SUSPENDED;
  - clear the automated price only when its own provider quote is no longer eligible, retaining the prediction row.
- Restricted EXECUTE on both trigger functions to service_role; authenticated and anon cannot call the SECURITY DEFINER trigger functions directly.
- Existing provider table RLS remains owner-scoped.

### Verified database behavior
- Ran a controlled integration test against one existing pending prediction: inserted a temporary test quote (2.01), verified the trigger updated the exact matching prediction, deleted the temporary quote, and restored the original prediction fields.
- Follow-up query confirmed zero leftover `MONEYBALL_TRIGGER_TEST` rows.
- Confirmed both provider_odds triggers are present and the active trigger function body contains owner, match, market, selection, freshness, prematch and suspension checks.
- Current live data still contains zero fresh mapped unsuspended prematch provider quotes within six hours. Today's prediction count remains 252, with 142 null odds and zero CONFIRMED quotes. The new guardrails do not manufacture prices; the feed remains blocked by the missing MoviOdds credential.
- Supabase advisors after migration: no new warning attributed to these trigger functions; existing unrelated findings remain (RLS tables with no policy, mutable search_path on another function, public pg_net extension, pre-existing SECURITY DEFINER grants, leaked-password protection disabled; performance unused-index notices).

### Application UI change
- `src/components/app/PredictionsView.tsx` now renders explicit odds status labels for CONFIRMED, STALE, SUSPENDED and MISSING, and checks the six-hour freshness window.
- Commit: `0eea9603164779217c06f5bfd860e36ed10af948`.

### Important remaining blockers
- No new bookmaker feed can produce live prices until a valid provider credential is configured. Current MoviOdds health remains `key_configured:false`; The Odds API cannot be validated against Belgian licensed books without its own key.
- The Play Store apps do not publish their private provider APIs; only their public comparison patterns have been adopted.
- The Odds API adapter is not deployed. Do not claim multi-bookmaker live comparison is active.
- Coupon creation still needs an end-to-end audit to ensure every leg requires an explicitly CONFIRMED, fresh, pre-match price; the trigger hardening alone does not certify every coupon UI path.
- The migration and UI commits are separate. No new live odds were ingested during this change because the feed has no credential.


## Coupon odds eligibility hardening — 2026-11-16

- Added `hasFreshConfirmedOdds()` in `src/lib/domain.ts`: requires odds > 1, explicit source and captured timestamp, age 0–6h, pre-match phase, and no suspended/stale/missing status.
- `saveCouponBatch()` now independently blocks MAIN/MEGA/EXTRA coupons if any leg lacks a fresh confirmed price. This is enforced in the save service, not only by a disabled button.
- Coupon preview now uses the same freshness predicate; stale or unsourced numeric odds are treated as missing for real coupon readiness. TEST coupons remain available for model-only simulation.
- Added unit tests for fresh, stale, suspended, in-play, missing-source/time, future timestamp and manual-source quotes.
- Commits: `66820efc26653cec9b1d0b94ae7140f3ff23056a` (domain helper), `46ce18e045c41f088d8756f7ee6bc7706d192ca0` (save guard), `808d2ed690bff0847737772004cde44bad907f9b` (coupon UI), `507d34db3868ccaf113cda064bc1a899a8648875` (tests).
- Migration file added to repository: `supabase/migrations/20261116134409_harden_provider_odds_prediction_sync.sql`, commit `c845958e6acdd4b76fdc32fb6df1516306402919`. The same migration is recorded in Supabase migration history as version `20261116134409`.

### Validation state
- Database trigger behavior was exercised with a temporary quote and the original prediction values restored; no test quote remains.
- Unit tests and TypeScript/build have not yet been observed passing in GitHub Actions in this session.
- Vercel status checks on the recent UI commits report `failure` with `build-rate-limit`; this is a Vercel account/build quota issue, not a verified source compilation error. Do not claim the Vercel deployment has completed.
- Latest source data query still finds zero fresh mapped prematch odds; a valid provider credential and successful feed sync are still required before real coupon prices can appear.


## Production health re-check — 2026-11-16 14:55 Europe/Brussels

### Confirmed healthy
- Supabase project `gzgeklcukrclgwbsmbsp` reports `ACTIVE_HEALTHY` (Postgres 17.11).
- Core tables exist: matches, predictions, provider_odds, odds_snapshots, coupons, coupon_legs, bankroll_transactions, scan_runs, match_results.
- Live Cloudflare Worker root `https://moneyball-global.damianwalus3.workers.dev` returns MONEYBALL GLOBAL 2.0 public shell; observed response time ~453 ms.
- Public Vercel URL `https://finalne-typy.vercel.app` returns a different page titled "Moneyball Intelligence", app-version 3.9.4, with tracker-specific copy; observed shell response ~145 ms. Treat this as a separate/legacy frontend until its deployment relationship is confirmed.
- Supabase MoviOdds GET health responds successfully in ~300 ms and correctly reports `key_configured:false`.
- Current Brussels-day fixtures in canonical matches table: 31 (25 scheduled, 3 live, 3 postponed).
- Current Brussels-day predictions: 252; 110 have a non-null numeric odds field; latest prediction row created 2026-11-16 13:17:53 UTC (14:17:53 Brussels). 24 rows were created in the preceding hour at the time of audit.
- FootyNomad sync requests return HTTP 200 and report 26 fixtures on latest refresh; results sync requests return HTTP 200 every five minutes.
- Today's scan_runs include 12 completed and 1 partial.

### Confirmed blockers / caveats
- No fresh mapped, unsuspended, prematch provider_odds quote exists within six hours.
- MoviOdds API key remains unconfigured, so there are no current bet365 quotes.
- Prediction cron job 11 (one-minute batches) is inactive. This was deliberately paused by migration `20261115195133_pause_overlapping_prediction_cron` to avoid overlapping heavy prediction runs. Do not reactivate it without replacing it with a bounded, non-overlapping batch scheduler.
- Result sync returns HTTP 200, but latest runs report 0 results saved / 0 predictions settled; alternate source reports 12 candidate matches, but no settlement was written in the latest checked run. This requires score/status matching audit before declaring automatic settlement healthy.
- The `moneyball-predict` endpoint returns 401 to an unauthenticated public GET; this is expected because `verify_jwt=true`, not proof of a broken function.
- Vercel checks on recent source commits fail with `build-rate-limit`; deployment of those changes is not confirmed.
- No logged-in end-to-end test of the protected app screens was possible in this audit. Public landing shell success is not proof that dashboard, coupons, statistics, or settlement screens work.

### Decision
- The product is not abandoned: database, Worker shell, FootyNomad refresh and result-sync scheduling are responding.
- It is not production-ready as a betting workflow: current odds feed is empty, prediction scheduling is paused, and settlement writes were not observed in the latest result-sync run.
- Next engineering work: (1) restore a bounded non-overlapping prediction batch scheduler, (2) audit result matching and verify at least one real finished match through prediction/coupon settlement, (3) activate a properly authorized odds feed, (4) unblock CI/build and confirm deployment, (5) authenticated E2E performance test.


## Professional production audit — 2026-11-16 (follow-up)

### Fresh database checks
- Current Brussels-day canonical fixture count: 34.
- Current Brussels-day prediction rows: 296; 186 have no numeric odds.
- Fresh mapped, unsuspended prematch provider quotes (captured within six hours): 0.
- All 864 rows in `match_results` have verified=true and both scores populated.
- All 864 matches with status=finished have a corresponding match_results row.
- There are 9 coupons total: 5 settled and 2 pending (the remaining 2 have other statuses).
- There are 6 pending coupon legs.
- 9,860 predictions across the database currently have settlement_status=pending. This is not, by itself, proof of a settlement bug: a separate check found zero pending predictions attached to matches currently marked finished, and zero pending predictions joined to verified result rows. Most pending predictions may belong to future/scheduled fixtures. Must break this down by match status and date before bulk reconciliation; do not bulk-settle blindly.
- Match statuses in the whole database: scheduled 1,439; finished 864; live 156; unknown 118; postponed 19.
- Result-source observations: FootyNomad 664 (latest 2026-11-15 22:51 UTC); ESPN 155 (latest 2026-11-16 14:10 UTC); TheSportsDB 17 (latest 14:10 UTC); OpenMatchday 13 (latest 2026-11-14 16:50 UTC). Secondary sources are therefore reaching the result-observation table.

### Scheduler diagnosis
- Active cron job 1 runs `moneyball-free-feed` at minutes 1,16,31,46 (every 15 minutes).
- Active cron job 2 runs `moneyball-results-sync?days=1` every 5 minutes.
- Odds cron job 10 is inactive.
- Prediction cron job 11 is inactive. Its old schedule was every minute and its request used a growing offset derived from elapsed minutes since 08:00, with batch_size=10. This is not a safe resumable queue: offset-based pagination can skip/repeat rows when the eligible fixture set changes, and the one-minute schedule was previously paused to prevent overlapping heavy requests. Do not simply reactivate it.
- Database has one active auth user, so current data is primarily scoped to one owner.

### Code-level findings
- `moneyball-results-sync` reads current-day FootyNomad fixtures and a set of alternate results providers. It first maps FootyNomad IDs, then uses exact normalized team order and a guarded date/time fallback. It deliberately refuses to settle ambiguous men's/women's duplicates and flags conflicting scores rather than guessing.
- The settlement routine writes a verified match result, marks the match finished, settles supported prediction markets, updates linked coupon legs and coupon status, and reconciles the coupon financial ledger. Unsupported market selections are skipped rather than force-settled.
- The production function currently has no demonstrated full end-to-end proof in this audit that a real newly-finished fixture progresses through source match -> verified result -> prediction -> coupon leg -> coupon financial ledger. Existing database totals show verified historical result rows, but that is not the same as a fresh live settlement test.
- `moneyball-predict` is active (version 210) and JWT-protected. It creates 1X2 and Double Chance records, plus independent Poisson goal-market rows. It stores selected prediction stake as €4.00. Its output explicitly marks missing odds/data as rejected and does not auto-create coupons. This function is expensive: it performs multiple external form/history lookups and batches DB writes. It needs a bounded, idempotent scheduler with a lock/lease and stable cursor before regular automation resumes.
- The function's generated 1X2/DC and GOALS rows are not evidence of calibrated probabilities or profitable performance. A historical backtest and calibration report are still required before any claim about hit rate/ROI.

### Current go/no-go
- Infrastructure: partial pass (database healthy; feed/result jobs scheduled; result observations and verified historical results exist).
- Prediction automation: fail/not active (cron paused; no safe replacement deployed).
- Bookmaker odds: fail/not active (zero fresh mapped prematch quotes; MoviOdds credential absent; odds cron disabled).
- Settlement: partial pass (historical verified results exist and no currently-finished match has pending predictions in the quick integrity checks; a fresh end-to-end settlement proof is still missing).
- Coupon accounting: partial pass (coupon records and settled states exist; 6 legs remain pending; full ledger audit and fresh controlled coupon settlement proof still required).
- Performance/build/deployment: not certified in this pass. Previous Vercel build-rate-limit remains a deployment blocker; protected authenticated screens were not tested.
- Decision: continue the project, but keep it in simulation/test mode. Do not enable real-money coupon eligibility or reactivate the old prediction cron. The next implementation must add an idempotent leased prediction queue, and the next test must exercise one real finished fixture through the entire result/settlement/ledger chain without fabricating scores. Odds remain a separate external credential/coverage dependency.


## Manual prediction scan fallback — 2026-11-16

- Added a manual full-day scan action to the authenticated dashboard in `src/routes/_authenticated/panel.tsx`.
- Button label: `Skanuj dzisiejsze mecze`. It calls the existing JWT-protected `moneyball-predict` Edge Function through the logged-in Supabase client.
- It processes today's Europe/Brussels date in sequential batches of 10 using the function's existing offset/batch_size contract. It does not launch parallel prediction calls. A hard ceiling of 100 batches prevents an unbounded browser session.
- It reports the number of matches analyzed, predictions created/updated, selected model picks and batch count, and surfaces function errors. It refreshes dashboard summary, selected picks and finance queries after a completed scan.
- The automatic fixture feed remains separately scheduled every 15 minutes; this button analyzes fixtures already synchronized into the canonical database. If a just-announced fixture has not yet been imported, wait for feed refresh or use the normal feed schedule.
- It does not create coupons or place bets. The existing coupon flow still enforces fresh confirmed odds. This is a manual operational fallback, not a replacement for a durable server-side leased queue.
- No cron schedule was re-enabled. No API keys or paid services were added.
- GitHub commits: `e1d15c59aba1496239a8b13f4d5e8df25cbca3ee` (button and sequential batch runner), `eab093eaa538c2a80ae0657f53ca4ecc71357a28` (Brussels date helper fix).
- Deployment/build and authenticated browser click test are not yet confirmed. The button is committed to `main`, but must not be described as visible in production until the deployment succeeds.


## Coupon eligibility guard and production URL audit — 2026-11-16

- Commit `617921a2e8d4ec6d2cfffc065d1cace363b41dcf` adds a persistence-boundary guard in `src/lib/coupons.ts`: new coupons cannot save a prediction unless verdict is `WYBRANY`, settlement is `pending`, and probability is strictly greater than 75. Cloudflare deployment workflow run `#384` and CI run `#781` both succeeded.
- Follow-up commits `ed0ed7698b01950d9c7f1659ecaf7accc4768fc2`, `5f3081eeadab69742591b913a15202d4663d1137`, and `61fa50ebfd067728296d74e2b0def3d679178c2c` extract the eligibility rule into `isEligibleCouponPrediction` and add tests for accepted, rejected, settled, threshold-equal and null-probability rows.
- CI run `#784` for commit `61fa50e` completed successfully: Deno Edge Function type check, tests, TypeScript type check and production build all passed.
- Cloudflare deploy workflows `#386` (commit `5f3081e`) and `#387` (commit `61fa50e`) were still in progress/pending at the time of this entry. Do not claim the latest guard/test commits are deployed until the exact latest SHA is confirmed successful.
- Correct production URL is `https://moneyball-global.damianwalus3.workers.dev/`. Public shell check confirms it describes the correct €4 analytical stake and the 1X2, Double Chance and Goals markets. The similar `moneyball-global-test.damianwalus3.workers.dev` URL is a test/staging host and still displays old €5 copy; do not mistake that for the production Worker. `/panel` is authentication-protected; public audit cannot inspect signed-in screens.
- Public Vercel URL `https://finalne-typy.vercel.app` is a separate/legacy Moneyball Intelligence tracker (app-version 3.9.4), not the documented production Moneyball Global Worker. Do not use it as proof of current production deployment.
- Supabase production data check: two recent test coupons have €4 stake each and exactly one stake transaction apiece; both remain pending and have no return transaction yet. One legacy test coupon contains an ODRZUCONY leg; it is preserved for audit and not modified. This is why the new guard must be tested on future saves, not by rewriting history.
- Latest observed results-sync function version 68 completed two recent cycles with 79 FootyNomad fixtures, 13 matches matched, 2 results saved, 26 predictions settled, 0 errors; ESPN dynamic selection used 2 leagues and 11 events. The second cycle had a longer reschedule reconciliation stage (about 2.6s), so keep collecting samples before claiming a stable overall runtime improvement.
- Current frontend route configuration already uses TanStack Router `defaultPreload: "intent"`, zero preload delay, and a 120-second preload freshness window. This is implemented, not a new fix to repeat. Coupon and match page data queries are still multi-stage; authenticated browser timing is unavailable because the panel requires login. Public shell timings are not representative of authenticated navigation.
- External technical references consulted: TanStack Router data loading and preloading docs (https://tanstack.com/router/latest/docs/guide/data-loading, https://tanstack.com/router/latest/docs/guide/preloading); TanStack Query request waterfalls (https://tanstack.com/query/latest/docs/framework/react/guides/request-waterfalls); Supabase query/index optimization (https://supabase.com/docs/guides/database/query-optimization, https://supabase.com/docs/guides/database/postgres/indexes); Cloudflare static assets and cache docs (https://developers.cloudflare.com/workers/static-assets/, https://developers.cloudflare.com/workers/cache/). These support the next performance investigation: identify and remove sequential data waterfalls and verify real query plans before adding indexes; static assets are automatically edge-served, while authenticated API/database requests need separate analysis.

### Next steps — do not repeat completed items
1. Confirm Cloudflare deploy run `#387` for exact commit `61fa50e`; then check production root metadata/copy and retain `/panel` auth boundary.
2. In a future real authenticated session, test creating a new coupon with an ODRZUCONY prediction and confirm it is blocked; test a valid WYBRANY >75% batch and confirm save succeeds. Never mutate old rows for this test.
3. Continue the existing scoped-query refactor documented above; prioritize route-specific query waterfalls and remaining full-history prediction consumers. Preserve all historical data and finance totals.
4. Observe the next real final results for the two €4 test coupons. Verify coupon legs, coupon terminal status, gross return, net profit/loss, and exactly-once ledger settlement after multiple cron cycles. Do not fabricate results.
5. Obtain authenticated navigation measurements before claiming menu-speed issue resolved. Public homepage latency alone is not enough.


## Bounded parallel reads for match and coupon pages — 2026-11-16

- Inspected the live source in `src/lib/db.ts`. The match and coupon page loaders had sequential chunk loops for predictions, match results, related coupon legs, odds snapshots, historical match rows and linked coupons. These were request waterfalls: later independent 100-ID batches waited for the previous batch even though they can be fetched independently.
- Added `fetchInChunks()`: preserves chunk order, runs at most four independent 100-ID chunks concurrently, and retains the existing owner-scoped filters, selected columns, per-request timeout and error handling. Applied it to the independent chunk reads in `fetchCouponPageData()` and `fetchMatchPageData()`. The initial four independent page reads were already parallel and remain unchanged. No database rows, coupon rules, refresh cadence, or historical data were changed.
- Commit: `d5c1539e2c8193f85b1fc8c3fcd2063b20c9e34c` — `perf(data): parallelize bounded match and coupon page reads`. Source was fetched back from GitHub at this exact SHA and confirmed to contain the helper and replacements.
- CI run `#786` for this commit was observed in progress at the time of this note. Cloudflare deploy run `#389` was pending behind the production deployment concurrency group. Do not claim this frontend change is live until CI and the exact-SHA Cloudflare deployment succeed.
- Previous deploy run `#388` for docs-only SHA `58c2274` was cancelled because a higher-priority queued production deployment existed; run `#387` was also cancelled. Run `#386` for SHA `5f3081e` had previously been in progress. Check the Actions page for the final state of `#386` and `#389` before drawing deployment conclusions.
- Latest available Supabase function logs for `moneyball-results-sync` show HTTP 200 cycles with measured execution times: 17:45 UTC 9.785s; 17:40 7.475s; 17:35 4.757s; 17:30 16.089s; 17:25 11.194s; 17:20 13.062s; 17:15 15.169s; 17:10 10.033s; 17:05 11.778s; 17:00 9.651s; 16:55 9.842s; 16:50 10.866s. This confirms repeated successful HTTP responses and variable latency, not a guaranteed speedup or zero internal errors; inspect structured function logs/request summaries for settlement counts when available.
- The CI page reports Node.js 20 deprecation and upcoming Ubuntu runner migration warnings; they did not fail CI run #785. These are maintenance warnings, not the present user-facing timeout cause.

### Next checks
1. Confirm CI `#786` and Cloudflare production deployment `#389` for exact SHA `d5c1539`; then verify the production Worker shell and, where possible, authenticated page navigation.
2. Compare before/after authenticated match and coupon page load timings across repeated visits. Do not claim the UI is faster solely because code now issues parallel requests.
3. Continue removing full-table history reads from legacy screens, preserving all-history financial totals through existing summary RPCs and using scoped/cursor reads where appropriate.
4. Continue monitoring results-sync cycle metrics and verify real match -> prediction -> coupon leg -> exactly-once €4 ledger settlement without synthetic scores.


## Prediction-page loader waterfall and production verification — 2026-11-16

- Follow-up audit found a concrete missing preload: `PredictionsView` calls `useTable("matches")`, `useTable("predictions")` and `useTable("coupon_legs")`, while the three route loaders (1X2, Double Chance, Goals) preloaded only matches and predictions. Because these are Suspense queries, the missing coupon-leg query could suspend after the first two reads. The route loaders now preload all three tables together through the existing `ensureTables()` Promise.all.
- Changed files: `src/routes/_authenticated/prognozy-1x2.tsx`, `src/routes/_authenticated/double-chance.tsx`, `src/routes/_authenticated/prognozy-gole.tsx`. The latest combined code commit is `40fc4dba402c4c787276c6201cdc456d3f2fe76b`.
- CI `#790` for SHA `40fc4db` succeeded (43 seconds). Cloudflare production deploy `#393` for the same SHA succeeded (1m 6s). Workflow run IDs: CI `43922433729`; deploy `43922433719`. All build/type-check/test/deploy steps shown in the jobs completed successfully.
- The production Worker root was rechecked and returns the Moneyball Global 2.0 public shell with the fixed €4 analytical stake. The root is not an authenticated panel performance test.
- The database contains 2,596 matches, 18,563 predictions, 877 match_results, 9 coupons, 22 coupon legs, 8 odds snapshots and 7 bankroll transactions at the time of inspection. No rows were modified by this audit.
- Reviewed indexes on the principal tables. The predictions unique index `(owner_id, match_id, model_version, market, selection)` already has the `(owner_id, match_id)` prefix used by today's prediction reads. The matches table already has owner/kickoff indexes; coupon legs and odds snapshots have owner/prediction indexes. No speculative duplicate indexes were added. This follows Supabase's guidance to inspect query plans and avoid over-indexing.
- Official technical references used:
  - TanStack Query request waterfalls: https://tanstack.com/query/latest/docs/framework/react/guides/request-waterfalls
  - TanStack Query parallel queries: https://tanstack.com/query/latest/docs/framework/react/guides/parallel-queries
  - Cloudflare Workers metrics and request duration: https://developers.cloudflare.com/workers/observability/metrics-and-analytics/
  - Cloudflare Workers Logs: https://developers.cloudflare.com/workers/observability/logs/workers-logs/
  - Supabase query optimization/index advisor and over-indexing guidance: https://supabase.com/docs/guides/database/query-optimization
- Latest results-sync measurement observed at 17:50:13 UTC was 13.510 seconds and HTTP 200. The recent 15-cycle sample ranges roughly 4.8–16.1 seconds, so the scheduled results sync remains operational but latency is variable; do not mark timeout prevention fully proven.
- The two active €4 test coupons remain pending. MONEYBALL #1 has two live legs (Lithuania–Liechtenstein and Iceland–Luxembourg) and one scheduled leg (Gibraltar–Malta). MONEYBALL #2 has one scheduled leg (Greece–Serbia), one legacy ODRZUCONY leg (Switzerland–Scotland) retained unchanged for audit, and one won leg (Faroe Islands–Moldova 1:0). Each coupon still has exactly one €4 stake transaction and zero return transactions. Do not settle either coupon until all legs have verified final outcomes; do not rewrite the legacy rejected leg.
- No authenticated panel navigation timing has been captured. It remains necessary to measure menu changes and first-load timings from a real signed-in session or Cloudflare/Browser telemetry; public root latency is not a substitute.

### Next verification / optimization queue
1. Collect repeated authenticated timings for Panel, 1X2, Double Chance, Goals, Matches, Coupons, History, Statistics and Bankroll, separating cold load from cached navigation.
2. Consider paginated/history-specific reads for the 18,563-row predictions table only after preserving all-history filters and Brier/Log Loss calculations; do not simply truncate records.
3. Monitor results-sync internal structured logs and real match settlements, including exactly-once bankroll returns.
4. Keep route preloading and bounded parallel reads; do not add duplicate indexes without EXPLAIN/Index Advisor evidence.


## Follow-up verification and next performance target — 2026-11-16

### Completed workflow verification
- Checked the final jobs for docs commit `aea730adb3fe9a3fb146de924a0a985200ce10c8`.
- CI workflow run `#791` / run ID `43922718349`: SUCCESS. Deno Edge Function type-check, tests, TypeScript type-check and build all completed successfully.
- Cloudflare production deploy workflow run `#394` / run ID `43922718316`: SUCCESS. Build for Cloudflare Workers and Deploy to Cloudflare Workers completed successfully.
- The functional code SHA `40fc4dba402c4c787276c6201cdc456d3f2fe76b` had already been deployed successfully by production deploy `#393`; run `#394` subsequently completed for the documentation commit. Production remains `https://moneyball-global.damianwalus3.workers.dev/`.
- This verifies CI and the production deployment workflow. It does NOT verify signed-in menu speed; no authenticated browser timings are available in this session.

### Newly confirmed full-history read on prediction screens
- Re-read current `main` source: `src/components/app/PredictionsView.tsx` calls `useTable("predictions")`, `useTable("matches")` and `useTable("coupon_legs")`.
- The `current` model scope only filters the already-downloaded predictions array in the browser using `isActivePredictionVersion()`. Selecting `Wszystkie wersje` also operates on the same complete in-memory array. Therefore the default view still downloads the full prediction history even when only the active model is shown.
- `src/lib/db.ts` currently uses keyset pagination in 250-row pages across four UUID partitions (at most two partitions concurrently) to fetch the full predictions table. This protects against deep OFFSET scans and reduces per-query timeout risk, but it still transfers all historical prediction rows to the browser.
- Previously inspected data volume was 18,563 predictions and 2,596 matches. The full-history transfer is therefore a concrete remaining performance cost, not a hypothetical rendering issue.
- The screen also calculates its selected-pick hit rate from the full in-memory history. Any optimization must preserve this all-history statistic (or replace it with an equivalent verified server-side aggregate), preserve active-vs-all model version semantics, and retain access to every historical prediction.
- Do not merely truncate the array, change the 120-second cache, or hide history. Next safe design is server-side scoped reads for the initial/current view plus cursor-paginated archive access; compute all-history market statistics independently with verified aggregate semantics. Keep edits/deletes and coupon-leg protections intact.

### Current results-sync latency sample
- Queried recent production Edge Function request logs for `moneyball-results-sync`.
- Version 68 at 2026-11-16 17:55:20 UTC returned HTTP 200 but took 20,238 ms. Previous samples: 17:50:13 13,510 ms; 17:45:09 9,785 ms; 17:40:07 7,475 ms; 17:35:04 4,757 ms. Earlier versions 65–67 also returned HTTP 200 with runtimes from about 10 to 16 seconds.
- This confirms the function continues to answer successfully but latency remains highly variable and has not been proven stable or timeout-proof. Continue inspecting structured summaries and stage timings; do not claim a permanent timeout fix.

### External research used for this decision
- TanStack Router data loading recommends coordinating route data early and loading independent requirements in parallel: https://tanstack.com/router/latest/docs/guide/data-loading
- TanStack Router supports intent preloading and reuse of cached/preloaded route data: https://tanstack.com/router/latest/docs/guide/preloading
- TanStack Query identifies dependent request waterfalls as a major performance footgun: https://tanstack.com/query/latest/docs/framework/react/guides/request-waterfalls
- TanStack Table documents server-side pagination and cursor-based pagination patterns: https://tanstack.com/table/latest/docs/framework/react/guide/pagination
- Community discussions on large React datasets consistently distinguish virtualization (render cost) from server-side pagination/filtering (network and memory cost); use as anecdotal guidance, not authoritative proof: https://www.reddit.com/r/reactjs/comments/1o2h9j7/frontend_devs_working_with_large_datasets_100k/ and https://www.reddit.com/r/reactjs/comments/1pk0ipl/how_to_optimize_tanstack_table_react_table_for/

### Next implementation sequence
1. Inspect active model-version definitions, prediction timestamp/market indexes, and existing summary RPCs before changing query shape.
2. Add an owner-scoped query for the current prediction screen's required slice; use deterministic keyset pagination for archive/history and avoid large IN lists or offset scans.
3. Preserve complete all-history hit-rate/statistics through a verified SQL aggregate or a paginated archive calculation; cross-check aggregate output against the existing full-history client calculation before switching.
4. Add tests for active/all model scopes, market filters, verdict filters, cursor boundaries, duplicate prevention and historical aggregate equivalence.
5. Run CI/build, deploy to the existing Cloudflare Worker, then compare cold and cached navigation in an authenticated session. Do not mark the menu-speed issue fixed without measured signed-in timings.
6. Keep monitoring the 5-minute results-sync schedule and inspect stage summaries, result settlement counts and exactly-once coupon ledger writes. Never fabricate outcomes or mutate historical coupons.


## Prediction screen server pagination — 2026-11-16

### Root cause
- `PredictionsView` loaded `useTable("predictions")`, downloading the complete 18,563-row table even though each view displays one market at a time.
- The full-history fetch used four UUID partitions and repeated keyset reads. PostgreSQL logs showed 11 prediction-table statement timeouts on Nov 15–16.
- The existing `predictions_verdict_idx` was selected for a representative owner+market+active-model query. It filtered owner/model after scanning rows and sorting.

### Database changes applied and verified
- Added `moneyball_predictions_page` as a SECURITY INVOKER RPC, explicitly scoped to `auth.uid()`, with validated market/model/verdict inputs, max page size 100, cursor pagination, and server-side totals/hit-rate stats.
- Added `moneyball_predictions_owner_market_created_idx` on `(owner_id, market, created_at DESC, id DESC)`, including model/verdict/settlement fields.
- First query-plan comparison for the representative page read:
  - Before composite index: 1,716.830 ms, 2,103 shared blocks.
  - After composite index: 3.666 ms, 44 shared hits + 3 reads, index-only scan.
- Initial full RPC plan materialized the shared CTE and spilled to temp blocks (270.183 ms). Replaced it with NOT MATERIALIZED CTEs and a bounded page CTE; latest full RPC EXPLAIN ANALYZE: 38.086 ms, 3,938 shared hits, zero temp reads/writes.
- Authenticated functional test:
  - Current 1X2 total 2,458; first and second pages each 50 rows; zero duplicate IDs.
  - pending 1,122; selected verified won/settled 2/2.
  - Current Double Chance 5,142; current Goals 8,312; all-version 1X2 3,324.
- No prediction, match, coupon, bankroll, or result rows were modified by these tests.

### Frontend changes in PR #63
- New `fetchPredictionsPage` client calls the RPC with 50-row pages.
- `PredictionsView` uses `useInfiniteQuery`; market/model/verdict/search filters are server-side; “Wczytaj kolejne 50” loads archive incrementally.
- Hit rate and counts come from the full database scope, not the loaded page.
- The three prediction routes no longer preload the full predictions table; they still preload matches and coupon legs needed by the UI.
- Successful and failed mutations invalidate the new `prediction-pages` cache.
- New migrations in repo:
  - `20261116183000_moneyball_predictions_server_pagination.sql`
  - `20261116183500_moneyball_predictions_page_composite_index.sql`
  - `20261116184000_optimize_moneyball_predictions_page_ctes.sql`
- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/63
- CI is not triggered on pull_request by the current workflow configuration; production deploy runs only on push to main. Do not merge/deploy until code validation is complete. After merge, verify CI and Cloudflare deployment before calling the frontend fix live.

### Remaining checks before release
1. Validate TypeScript and production build for PR #63.
2. Add/execute regression checks for page cursor ordering, verdict/search filters, current/all model scope, and full-scope hit-rate parity.
3. Merge only after checks pass; confirm production deploy success.
4. Measure authenticated navigation timings after deployment; public Worker root timings are not a substitute.
5. Recheck all other full-history consumers (History, Results, Statistics, Matches, Coupons and scan deduplication) separately; this PR only fixes prediction screens.


## Release confirmation — prediction screen pagination — 2026-11-16

- PR #63 merged to `main` as commit `37eac0b628499b5e4cb5ea6c30d0bdda541d8dd0`.
- GitHub Actions CI #798 / run ID `43926120481`: SUCCESS. Deno Edge Function type-check, tests, TypeScript and build all succeeded.
- Cloudflare production deploy #396 / run ID `43926120530`: SUCCESS.
- Cloudflare Worker production URL: `https://moneyball-global.damianwalus3.workers.dev/`.
- Exact deployed Cloudflare Version ID: `4754b474-5f42-426f-bfd5-cf866f8b28f8`.
- Deploy log confirms upload of the new `PredictionsView` asset and the updated 1X2/Goals route assets.
- The earlier note in the PR-stage section saying CI had not run and merge was blocked is superseded by this release confirmation.
- This confirms the production deployment pipeline and exact Worker version. It does NOT establish authenticated panel navigation timings; the signed-in browser session was unavailable, and a public-root fetch could not be independently completed in this environment.

### Post-release results-sync sample
- Version 68, 2026-11-16 18:00:07 UTC: HTTP 200, 7,805 ms.
- Version 68, 18:05:06 UTC: HTTP 200, 6,645 ms.
- Version 68, 18:10:07 UTC: HTTP 200, 7,561 ms.
- Each structured request summary: dates [`2026-11-16`], fixturesFetched 79, matchesMatched 13, resultsSaved 2, predictionsSettled 26, couponLegsSettled 0, alternateResultsFetched 14, alternateResultsMatched 13, errors 0.
- Three consecutive cycles show improved and consistent latency versus the earlier 20.238 s outlier, but keep monitoring; do not claim zero future timeouts. Coupon-leg settlement remains unverified by these cycles.

### Next regression targets
- Do not repeat full-history fetching on other screens. Remaining identified consumers include History, Results, Statistics and SettleMatchDialog; scan import deduplication also needs a separate safe strategy.
- Convert each screen to owner-scoped queries/pagination or a verified aggregate while preserving full historical records, search, model-version scope, result corrections and coupon relationships.
- The prediction screen page uses created_at/id cursor order; if later changing sort order to kickoff date, redesign the cursor and add duplicate/missing-row regression tests before shipping.
- After each release, compare full-scope totals and hit rates against SQL, test first/next pages for duplicate IDs, and verify all three market filters.
- Keep the authenticated menu-speed issue open until actual signed-in P50/P95 navigation measurements are available.


## Next performance wave — Results and match settlement — 2026-11-16

### Results screen root cause and implementation
- The Results screen previously loaded all `matches`, `predictions` and `match_results`, then filtered to a rolling 96-hour window in the browser.
- A DB count showed 1,035 fixtures and 6,624 predictions in that window, so merely applying a date filter after downloading all history was not enough.
- Added owner-scoped `moneyball_results_page` SECURITY INVOKER RPC:
  - filters rolling 72-hours-back / 24-hours-forward window in SQL;
  - applies FINAL / rejected / JACKPOT and search filters on the server;
  - returns 30 matches per page with only required match/result/pick fields;
  - calculates total match/pick/selected/verified/missing-result counters over the complete filtered scope;
  - stable cursor `(kickoff_at,id)`, capped at 50 rows;
  - active model + MANUAL scope preserved.
- SQL plan work found that serial correlated count subqueries caused high cost. Replaced them with a single active-predictions-per-match aggregate. Then reduced payload to only fields used by the Results UI.
- Final function EXPLAIN ANALYZE: 71.369 ms; no temp spill. Earlier full-row JSON payload measured 3.36 s, which was rejected and replaced before frontend release.
- Authenticated DB regression tests:
  - first/second pages: 30 + 30 rows, zero duplicate match IDs;
  - 972 filtered matches, 6,616 active predictions, 26 selected picks, 262 verified results at latest sample;
  - FINAL=13 matches, rejected=972, JACKPOT=0, search Chernihiv=1;
  - requested page size 100 is capped to 50.
- Migrations applied:
  - `20261116190000_moneyball_results_server_pagination.sql`
  - `20261116190500_optimize_moneyball_results_page_aggregation.sql`
  - `20261116191500_reduce_results_page_payload.sql`

### Match settlement dialog
- Removed its dependency on full `useTable("predictions")`.
- Added owner-scoped `fetchPredictionsForMatch(matchId)`; only predictions belonging to the selected match are fetched.
- Save is blocked with a clear error if that match's prediction query fails, avoiding an unsafe partial settlement.
- Existing full coupon-leg, coupon and result inputs remain unchanged; no settlement rules, transactions, or history are altered.

### Frontend release status
- Branch: `perf/scoped-results-and-settlement`.
- Results UI now uses `useInfiniteQuery`, with 30-match “load more” pages and server-side filters.
- `useAction` resets result pages after result sync/settlement to refresh only the first page, instead of refetching every loaded page.
- This wave still requires GitHub CI, TypeScript, production build and Cloudflare deployment before release.
- History and Statistics still need their own safe full-history refactors; do not mark all menu screens optimized.


## History / settlement queue pagination — 2026-11-16

### Root cause and replacement
- `Historia` previously loaded all matches, all 18,563 predictions, all match results and all coupon legs into the browser, then repeatedly filtered predictions per match.
- Added SECURITY INVOKER RPC `moneyball_history_page`, scoped by `auth.uid()`, with 30-match cursor pages (maximum 50).
- Preserves the previous queue rules:
  - TODO: kickoff is in the past, match is not cancelled/postponed, no verified result, and there is either a selected pending prediction or a pending coupon leg tied to a selected prediction.
  - DONE: verified match result or cancelled/postponed fixture.
  - TODO order is oldest kickoff first; DONE order is newest first; null kickoff fixtures remain at the end of DONE.
  - Search and tab counters retain prior semantics.
- Each page returns only the match, its latest result, and predictions belonging to that match. No global predictions array is loaded.
- Match settlement dialog continues to load predictions only for the chosen match (PR #64); existing coupon legs, coupons and result rows are retained for the settlement routine.

### Database regression checks
- Current direct counts: TODO=3, DONE=897.
- RPC returned TODO first page=3 and DONE first/second pages=30+30, with zero duplicate match IDs.
- Search `Chernihiv` in DONE returned 2 matches; requested page size 100 is capped to 50.
- Coupon-leg integrity check: 0 mismatches between `coupon_legs.match_id` and the linked prediction's `match_id`; no pending coupon legs with null match_id.
- Authenticated EXPLAIN ANALYZE for first DONE page: 33.572 ms, 2,419 shared hits, zero temp spill.
- No data rows, historical results, coupons or bankroll transactions changed.

### Migration and frontend
- Applied migration: `20261116193000_moneyball_history_server_pagination.sql`.
- Branch: `perf/history-pagination`.
- `Historia` now uses `useInfiniteQuery` and a “Wczytaj kolejne 30” action; its route prefetches only the first TODO page and the small tables still needed by SettleMatchDialog.
- Mutations reset the history page cache so corrected results re-enter the proper queue.
- Paginated query polling stops when more than one page is loaded, avoiding sequentially refetching every page; focus/reconnect refetch is disabled for this large list. This follows TanStack Query guidance that infinite-query refetches fetch stored pages sequentially and that limiting refetches reduces network work: https://tanstack.com/query/latest/docs/framework/react/guides/infinite-queries
- Still requires CI, TypeScript/build, merge and Cloudflare deploy validation.
- Statistics remains the last major full-history consumer and needs a separate aggregate/detail design; do not mark all screens optimized yet.


## Settlement-context follow-up on current main — 2026-11-16

- Main now contains the previously separate History pagination work and the Results pagination implementation. This follow-up branch is based on the current main SHA `95d0359d55bdc5794c0fb9ee31aed1b920f620a4`; it does not replace or revert the History work.
- Results page first-page preloading added to the route loader and server search debounced by 250 ms. Existing results page cache remains at 10 minutes.
- SettleMatchDialog still had three whole-table reads (`coupon_legs`, `coupons`, `match_results`) even after the History change had scoped predictions to one match.
- Added `fetchMatchSettlementContext`: query predictions and latest result for one match; discover affected coupons through those prediction IDs; then load **all legs** for those coupons and only the affected coupon rows. This is essential because coupon status and combined odds must use all three legs, not only the current fixture.
- `useAction` invalidates `match-settlement-context` after mutations.
- The live `moneyball_results_page` function now also includes the required `note` key in each prediction JSON object. Added migration `20261116195000_moneyball_results_page_include_prediction_note.sql` to keep the repository schema history aligned with the live DB.
- Authenticated read-only regression: 30+30 rows, 0 duplicate match IDs, 6,538 active predictions across 966 matches at sample time, 26 selected, 0 missing `note` keys. Counts vary with the rolling time window.
- Existing two test coupons still have exactly three legs each; this check did not alter either coupon or any transaction.
- This follow-up must pass a fresh CI run on its exact PR head. Do not merge if CI cannot be confirmed.


## Statistics screen scoped prediction reads — 2026-11-16

- Root cause: Statistics used `useTable("predictions")`, downloading all 18,563 predictions before filtering to active model/manual entries and top-two European domestic leagues.
- Authenticated SQL baseline at implementation time: 2,596 matches, 18,563 predictions, 344 eligible top-two European matches, 1,141 active-model/manual predictions attached to those matches; 9 coupons and 22 coupon legs.
- Added `fetchStatisticsPageData`:
  - loads matches, coupons and coupon legs through the existing keyset-paginated `fetchAll` loader (important: direct PostgREST SELECT would silently cap at 1,000 rows);
  - applies the exact existing `isEuropeanTopTwoLeague` function in the domain layer, avoiding a second, subtly different SQL copy of the league rules;
  - requests predictions only for eligible match IDs and only active model 3.8 / MANUAL versions, in 100-match chunks with bounded parallel waves.
- Statistics calculations and UI remain unchanged: selected/rejected/settled counts, 1X2/DC/Goals separation, Brier, Log Loss, calibration, multiclass 1X2, league/bucket hit rates, coupon ROI and incomplete-payout safeguards are still computed by the existing domain functions.
- Route loader prefetches the scoped dataset; query cache is invalidated after mutations.
- No DB migration or data writes required. This reduces prediction payload from 18,563 to about 1,141 rows (about 93.9% fewer) while preserving full active-model history for the supported league scope.
- The implementation was already present on `main` at SHA `9d639ad8fa4e6f75ddc5f8b7ca06140c0cea253a` (same scoped query and route wiring), so a duplicate/stale PR #72 was closed without merging; no code was reverted.
- Production CI #811 passed: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/43931645379
- Production Cloudflare deploy #402 passed: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/43931645518
- Worker version ID: `d4af00f2-f226-464c-8f0a-49cf64a3f977`; production URL: https://moneyball-global.damianwalus3.workers.dev
- Duplicate PR closed: https://github.com/damianwalus3-jpg/moneyball-global/pull/72
- Authenticated screen latency still needs a real signed-in UI measurement; CI/deploy success does not establish menu speed.


## Cache consistency guard — 2026-11-16

- Follow-up audit found `deleteRow` did not invalidate the raw table cache, unlike `insertRows` and `updateRow`. After a delete, React Query could refetch a table through the still-warm raw cache and temporarily reintroduce the deleted row in statistics or related screens.
- Added raw table cache invalidation before delete, matching insert/update behavior.
- Added targeted statistics and match-settlement-context invalidation to `useAction` error handling, because a multi-step settlement may have partially written before a later operation fails. This ensures affected screens re-read current database state instead of showing stale derived data.
- No schema or data changes. CI required before merge.


## Post-deploy runtime audit — 2026-11-16 19:30 UTC

- Production Worker SHA `9d639ad8fa4e6f75ddc5f8b7ca06140c0cea253a` deployed successfully as Cloudflare Worker version `d4af00f2-f226-464c-8f0a-49cf64a3f977` (deploy workflow #402). CI #811 passed.
- The deployed asset manifest includes a dedicated `statystyki-*.js` bundle; the route uses `statisticsPageDataQuery` and no longer calls `useTable("predictions")`.
- The attempted duplicate PR #72 was closed without merge because its scoped-statistics implementation was already present on main. No code was reverted or duplicated.
- Supabase PostgreSQL log audit for 10:07–19:30 UTC found 23 PostgREST statement-timeout events involving the old unscoped `predictions` keyset scans, between 12:13:49 and 12:36:27 UTC. These all predate the current 18:43 UTC production deploy; no later PostgREST prediction timeout was observed in the queried window.
- Results-sync function version 68 continued returning HTTP 200 every 5 minutes. Recent execution times between 18:50 and 19:15 UTC ranged 4.859–9.496 seconds; earlier 17:55 UTC peak was 20.238 seconds. No 5xx response was observed in the queried logs. Latency remains variable, so timeout elimination is not claimed.
- Next: monitor logs after this deployment for recurrence of prediction timeouts and obtain a real authenticated Statistics / Results / History / menu timing measurement. Public root latency is not a substitute for authenticated measurements.


## CSV import duplicate lookup — deployed to MONEYBALL GLOBAL Main (2026-11-16)

- PR #73 was merged as `f8004c60032323b7bff72b9850944b5687b4aed2`. The implementation is now on `main`.
- `src/lib/scan-import-service.ts` no longer calls `fetchAll("predictions")` to detect CSV duplicates. It calls `fetchExistingPredictionKeysForMatches`.
- The helper is owner-scoped, queries only imported match IDs in batches of 100, selects the duplicate identity columns, and keyset-pages each batch by UUID in pages of 1,000 rows. This avoids both a full prediction-history scan and the PostgREST 1,000-row response cap.
- Duplicate identity remains `match_id + model_version + market + selection`; already-existing predictions are skipped, never overwritten or deleted. New rows remain inserted in existing batches of 500. No DB migration was needed.
- Exact PR-head CI run #816 passed all steps: Deno checks, tests, TypeScript and build.
- Main CI run #817 passed. Main Cloudflare deployment run #818 passed all steps, including build and deploy.
- Cloudflare Workers Builds check for the merged main commit also completed SUCCESS (build `c7d7946e-0e63-4bd5-a944-7d30536ad435`). The earlier immediate PR-build failures are not the current main status.
- Production Worker: `https://moneyball-global.damianwalus3.workers.dev`; deployed Worker version: `fd91d2df-6d76-45b5-b5c4-09161e11c863`.
- Public production root was rechecked after deployment and returned the MONEYBALL GLOBAL 2.0 page with the correct €4 analytical stake. The authenticated `/panel` route correctly requires login; authenticated menu timing has not been measured.
- Read-only database verification after deployment: matches 2,596; predictions 18,563; coupons 9; coupon legs 22; match results 883; bankroll transactions 7. No coupon, leg, bankroll or transaction rows were altered by this change.
- The active results-sync cron remains `*/5 * * * *`. The audited 19:20–19:40 UTC sync executions returned HTTP 200 in about 7.1–9.0 seconds. PostgreSQL timeout search for 19:18–19:45 UTC returned no timeout events.
- Do not repeat this scoped CSV deduplication work. Continue monitoring only for regressions or new bottlenecks; do not modify historical financial records without explicit user instruction.


## History route navigation latency follow-up — 2026-11-16

- Audit found the History route loader was awaiting three whole-table reads (match_results, coupons, coupon_legs) in addition to prefetching the first paginated history page.
- Those three reads were obsolete: the current SettleMatchDialog obtains a scoped settlement context only after a specific match is selected, via fetchMatchSettlementContext.
- Removed the redundant whole-table reads from the History route loader.
- Changed the first history page prefetch to background/non-blocking. The History component already owns explicit loading and error states, so the page shell can render immediately while the first page loads.
- No settlement logic, coupon data, match results, bankroll, or historical records are modified. The selected-match dialog continues to fetch and validate its own complete affected-coupon context before allowing settlement.
- Validation completed: PR #74 merged as `0658b2db5183d12578d2a80d38e16b103907fce1`; main CI run #820 passed (https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/43944242435); Cloudflare Main deploy run #408 passed (https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/43944242470).
- Deployed production Worker version: `4413a358-877a-40a7-bf72-622a93f16f6f` at https://moneyball-global.damianwalus3.workers.dev.
- The Vercel status check reported its separate build-rate-limit failure; it is not the production host and did not block the successful Cloudflare deployment.
- This is a targeted reduction of History navigation's blocking work. Actual authenticated navigation latency still requires a signed-in browser measurement; do not claim the entire menu issue is solved.


## Prediction tabs — scope match reads to visible rows (2026-11-16)

- Audit found all three prediction tabs preloaded the complete matches table (2,596 rows at the last authenticated baseline) before showing the screen, even though the visible list is paginated to 50 predictions.
- Replaced the initial full match-table dependency with an owner-scoped lookup for only the distinct match IDs referenced by the currently loaded prediction pages, in batches of 100.
- The full match list is now fetched only when the user opens the manual prediction form; the form shows a loading message while that deferred list is fetched.
- Coupon-leg checks remain fail-safe: edit/delete controls are unavailable until the coupon-link table has loaded successfully, and delete still refuses any prediction linked to a coupon.
- Prediction pagination, market filters, historical calculations, and all saved records remain unchanged. No database migration or data write is required.
- PR #75 merged to main as `ea82a03b4e0601150c8529726bc365d8eba46d41`. Corrected CI run #823 passed all steps (tests, TypeScript and build): https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/43945359085.
- Cloudflare Main deploy run #410 passed all steps: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/43945533638.
- Deployed production Worker version: `aac45b87-2a60-47a8-8c4b-c376e125b476` at https://moneyball-global.damianwalus3.workers.dev.
- No database migration or data writes were made.


## 2026-11-17 — MONEYBALL GLOBAL MAIN: import and scan pipeline repair
- Production remains Cloudflare Worker MAIN and branch `main`; do not switch to TEST or Vercel.
- OpenMatchday's technical folder IDs now supply explicit tier metadata. The public-source parser normalizes league/country labels while preserving the provider folder in the external ID. The manual sync, scheduled predictor and frontend use consistent European men's tier-1/tier-2 eligibility.
- The scheduled predictor now imports today's FootyNomad global feed and public-source fixtures into `matches` before the first prediction page, then deduplicates by Brussels date and ordered team pair. The scheduled response includes `scheduled_import` counters.
- Active Edge Function versions: `moneyball-public-sources v61`, `footynomad-sync v86`, `moneyball-predict v241`. Cloudflare deploy #685 and CI #1099 passed; 61 tests passed, including European league scope regressions. The scheduled importer logs `scheduled_import` JSON counters and requires explicit source/external ID metadata.
- OpenMatchday's current index has 75 competitions overall and only 38 eligible European domestic tier-1/tier-2 competitions. This is a source coverage ceiling, not complete Europe. Finding additional free, reliable sources for missing European first/second divisions remains open.
- Existing out-of-scope/historical rows were not deleted. The display and prediction filters exclude them.
- The 17 Nov 2026 runtime audit after the 08:00 Brussels scan is still pending; verify scheduled import counters, XGoalsPro cache writes, historical form usage, coverage delta, league scope and non-empty source/rationale before marking this repair validated.


## Live production verification — 2026-11-17 07:37 Europe/Brussels

- Corrected the interpretation of today's 265 legacy prediction rows: the out-of-scope examples (UEFA Nations League, Scotland Lowland League, France National 2 and ENG_7) were generated by older model versions before the current v241 scope/import repair. They are not evidence that v241 generated those picks. Preserve them as history.
- Production SQL helper `moneyball_is_european_top_two_league(country, competition)` was executed against every match whose kickoff falls on 17 Nov in Europe/Brussels. Result: 98 raw FootyNomad rows, exactly 2 eligible top-two domestic matches. No OpenMatchday rows currently in that day range. The two eligible rows are Warrenpoint Town–Glenavon FC and Rathfriland–Moyola Park (Northern Ireland Championship); both are present in `matches` and the feed.
- Frontend `mecze.tsx` applies `isEligibleEuropeanMatch` after Brussels-day filtering; Statistics and coupon candidate code also apply the shared European top-two helper. Existing out-of-scope prediction history is retained but excluded from the scoped views/summary logic. Do not delete old rows.
- Current time at audit: 07:37:24 Europe/Brussels. Prediction cron is active every minute but returns HTTP 200 with `skipped=true, reason=cooldown`, `next_scan_at=07:00 UTC` (08:00 Brussels). Scan state is still completed from the prior run; do not bypass the lease/cooldown. Today's scheduled importer has not yet emitted its `scheduled_import` metrics, so v241's actual scheduled import/prediction execution remains unverified.
- FootyNomad feed refresh is healthy: 2/2 fixtures, latest refresh 07:31 Brussels, no duplicates; feed records updated in cache and both fixtures already exist in `matches`. XGoalsPro cache currently has 2 fresh rows from 06:38 Brussels, plus 10 MONEYBALL_PUBLIC_AGGREGATOR rows. This confirms writes occurred, but the two eligible matches still need per-match coverage verification in the post-scan batch.
- Current runtime gate: do not declare the app fully working until the 08:00 scheduled batch produces `scheduled_import` JSON, processes both eligible fixtures, saves fresh source/rationale and reports prediction outcomes; then validate UI visibility, odds eligibility and the €4 ledger/coupon settlement path. No historical records were deleted or rewritten.


## Production repair — manual odds path and current source audit (2026-11-17)

- Fixed the manual odds promotion dead-end. The previous OddsForm promotion guard required `Number(prediction.confidence) >= 55`, while the current prediction engine intentionally stores `confidence: null` because model coverage is not calibrated confidence. A qualifying model pick rejected only for missing odds could therefore never be promoted by entering a manual price.
- Added `canPromoteManualOdds` with strict gates: rejected only for missing current odds; probability strictly above 75%; model_coverage >=55; at least 3 historical matches per team; non-baseline model source; nonempty data source and rationale; future scheduled fixture; eligible European men's top-two competition; valid selection; no reserve/youth team. Manual quote additionally requires a valid HTTP(S) source URL and capture time within the previous 6 hours. Unverified/stale entries are saved as MISSING and cannot qualify.
- Prediction function now persists `model_coverage` and `model_source_type` for 1X2/DC and GOALS rows, enabling the UI to evaluate manual prices against the actual model coverage. The same coverage metadata is not inferred from the confidence field.
- CI #1110 passed: Deno Edge Function type-check, 65/65 tests, TypeScript type-check and build. Cloudflare deploy #696 succeeded on branch main, commit `e339232717ca0d4db57a81caa84e1e1dffe0380c`. Public production Worker smoke fetch returned title MONEYBALL GLOBAL 2.0 and the expected €4 stake / 1X2, DC, Goals and settlement panel description (1.44 s fetch latency; this is not an authenticated UI interaction benchmark).
- Supabase production `moneyball-predict` deployed as ACTIVE v242 (`verify_jwt=false`, same as prior active config) from the same commit. Verify the next scheduled prediction batch writes the new coverage metadata before claiming the manual odds workflow is E2E complete.
- Correction on data semantics: XGoalsPro records for today's two eligible Northern Ireland Championship fixtures contain last-10 match results and goals-for/goals-against only; no `xg_for` / `xg_against` fields. They provide recent form, NOT measured xG. The model must report `xg_used=false` unless another source supplies actual xG. Do not label these records as xG observations.
- Odds provider remains a blocker for automatic pricing: MoviOdds key is not configured; provider_odds has 219,022 historic rows but 0 fresh unsuspended prematch quotes in the last 6 hours. Bwin/Kambi probe functions currently return 404. Bwin's published Sports API is a documented partner API, not a verified anonymous keyless feed. No scraping of bookmaker websites is to be added without explicit authorization. With the no-API-key project constraint, the validated manual price entry is the supported fallback; no automatic coupon should be generated without a fresh, sourced quote.
- Do not mark the whole app complete. The 08:00 Brussels scheduled scan still needs a live runtime audit: scheduled_import counters, two eligible fixtures, fresh prediction coverage, xG truth flags, current price availability, and coupon/bankroll integration.


## Additional hardening — manual odds URL validation and recurring audit (2026-11-17 07:50 Brussels)

- Manual odds form now blocks submission unless `source_url` is a syntactically valid HTTP(S) URL with a hostname, and shows a field-level error. This matches the promotion rule; previously it was only a visual label and a missing URL silently saved a non-qualifying quote.
- Latest code commit: `d57240977ef241e445139f5a260cdefdde95d79d`. Moneyball CI #1119 SUCCESS (Deno, tests, TS, build). Cloudflare deploy #705 SUCCESS (all deploy steps complete). The public Worker MAIN smoke fetch still serves MONEYBALL GLOBAL 2.0 and the €4 panel. The preceding complete code commit `c9fed7133353824415fe9ecad913a41fa610f1a0` also passed CI #1118 and deploy #704.
- Existing one-time post-scan audit automation was converted into a daily 08:15 Europe/Brussels audit starting 18 Nov 2026. Automation ID `6afbeb034e4c81919dd6ad7d554497e0`. It now checks scheduled_import metrics, strict Europe men's tier-1/2 filters, model coverage vs verified market, real xG semantics, odds freshness and source URL, €4 returns, coupon settlement/idempotency, CI/deploy and writes the audit into both project docs. Daily 08:00 Europe/Brussels fixture scan remains active.
- At 07:50 Brussels on 17 Nov, the 08:00 scheduled scan had not yet started; scan state still showed next_scan_at=07:00 UTC. Do not force it. Today's FootyNomad feed cache had 2 rows, 0 still NS/upcoming at that timestamp. Wait for the scheduled batch and inspect scheduled_import logs before judging runtime import.
- Live TipsAudit endpoint validated at 06:49 UTC: 292 global fixture records, including stale historical fair snapshots and current international fixtures. Fair odds are margin-removed market probabilities, not bookmaker payout prices. Feed attribution is required; PredictionsView already displays a visible TipsAudit link and clearly labels fair odds as not a bookmaker offer. Do not use fair odds as coupon odds. The two valid Northern Ireland domestic fixtures must still have a fresh real quote (provider or verified manual) before they can enter coupons.
- Bwin/Kambi probe Edge Functions are active but their source code intentionally returns HTTP 404; they are not usable feeds. MoviOdds sync is active but has no configured MOVIODDS_API_KEY. Do not scrape bookmaker pages or insert synthetic prices. Manual sourced quote remains the current supported fallback.
- Project remains in progress; do not claim full completion until the next scheduled scan and authenticated end-to-end workflows pass.


## Production audit continuation — 2026-11-17 08:00–08:05 Europe/Brussels

- Live database clock: 08:00:58 Brussels. Scheduled scan state for 2026-11-17 completed at 07:00:19 UTC (08:00:19 Brussels): status `completed`, 1 batch, 2 fixtures processed, no error, next scan 14:00 UTC (15:00 Brussels).
- Production `matches` contained 98 rows with a Brussels kickoff date of 2026-11-17. The production SQL helper `moneyball_is_european_top_two_league` plus `gender=men` classified exactly 2 as eligible: Warrenpoint Town–Glenavon FC and Rathfriland–Moyola Park (Northern Ireland Championship). The other 96 rows are out-of-scope feed records and remain preserved; do not delete them.
- Both eligible matches already had 1X2, DOUBLE_CHANCE and GOALS prediction rows (13 and 12 rows respectively), but every current pick was `ODRZUCONY`. Rejection reasons were either probability below the strict >75% candidate threshold or missing current confirmed odds. No valid coupon should be forced.
- `provider_odds`: 219,022 rows, latest capture 2026-11-16 02:11:13 UTC, 0 unsuspended quotes captured in the previous 6 hours. Automatic bookmaker odds remain unavailable.
- Prediction data confirms last-10 goals/results are present but real xG is not: `xg_used=false`, no historical xG sources; confirmed lineups and injury feeds are unavailable. Do not describe recent goals form as xG or invent squad information.
- Last-24h Edge Function logs at audit time: `moneyball-predict` 957 requests, avg 2.1 s, p95 4.6 s, max 30.5 s, 8 HTTP 5xx; `moneyball-results-sync` 287 requests, avg 7.5 s, p95 13.5 s, max 26.8 s, 0 5xx; `moneyball-free-feed` 98 requests, avg 2.1 s, p95 3.2 s, max 9.6 s, 0 5xx; `moneyball-movi-odds-sync` 14 requests, avg 0.8 s, p95 2.7 s, max 4.1 s, 3 5xx. Investigate predict 5xx and MoviOdds 5xx; results-sync latency is still a performance risk.
- Code audit found a scope inconsistency in Statistics: `fetchStatisticsPageData` and the Statistics route filtered with `isEuropeanTopTwoLeague(country, competition)` only, unlike the Matches view which also excludes explicit non-men gender and reserve/B teams. Fixed both layers to use the canonical `isEligibleEuropeanMatch(match)` helper:
  - `8f7f83074aca56be7ecf031aa5ba1109d3280d2a` — DB statistics query excludes non-eligible gender/reserve fixtures.
  - `6a408f8a7fe9b3352744de4e1ac58023fdd784c9` — Statistics UI uses the same strict fixture scope.
  - Existing `domain.test.ts` already contains the regression assertion that a women's fixture is rejected by `isEligibleEuropeanMatch`; the DB and UI now both consume that helper.
- Validation/deployment: GitHub combined status showed Vercel pending for the DB commit and Vercel build-rate-limit failure for the UI commit; this is not the production target. Available GitHub workflow lookup returned no PR-triggered runs for these commits. No CI success or Cloudflare deployment for these two commits is confirmed yet. Do not claim the fix is live until the correct Cloudflare CI/deploy workflow reports SUCCESS for the exact MAIN SHA.
- Version semantics: `MONEYBALL GLOBAL 3.8` is the prediction model version in source/UI; Supabase Edge Function deployment `v242` is a separate deployment revision, not a version mismatch.
- Remaining priorities: (1) verify CI and Cloudflare deploy for the statistics-scope fix; (2) investigate the 8 predict 5xx and 3 MoviOdds 5xx from logs; (3) reduce results-sync latency without risking settlement idempotency; (4) resolve automatic odds availability under the no-API-key constraint; (5) finish authenticated production E2E and scoped-query/performance work. Project remains IN PROGRESS.

## Public source authentication repair — 2026-11-17 08:10 Europe/Brussels

- The first live scheduled batch on Edge Function v242 logged `Public sources HTTP 401` twice. Root cause was confirmed from request logs: `moneyball-predict` used the new service/secret key as `Authorization: Bearer ...` when calling `moneyball-public-sources`, while that endpoint had `verify_jwt=true`. The gateway saw no valid JWT (`jwt_role=""`) and rejected the request before the public handler ran.
- The endpoint is genuinely public/read-only: its code only aggregates public fixtures, form, and Elo feeds; it does not read or return private user data. Deployed the unchanged aggregator as ACTIVE v62 with `verify_jwt=false`. This matches current Supabase guidance for public endpoints and service-to-service calls; see Supabase Authorization headers and Securing Edge Functions docs (updated 2026-10-22).
- Persisted the setting in new `supabase/config.toml`: `[functions.moneyball-public-sources] verify_jwt = false`. Config commit: `48e390e87ee68c2030641b6dfe1a609f4993abf4`.
- Removed the secret bearer token from the caller entirely: `readPublicSourceForms(date)` now sends only the publishable `apikey` header to this intentionally public endpoint. Removed unused `CRON_JWT_TOKEN` global. Source commit: `9d71b6e01e5f84f364eb41bb8fc8c464cf9094553`. Deployed `moneyball-predict` ACTIVE v243 with `verify_jwt=false` (cron token validation remains in the handler for scheduled work).
- Verification: public endpoint GET for 2026-11-17 returned HTTP success and JSON `ok=true`, `api_key_required=false`, `source_count=4`, `raw_fixtures=11`, `european_fixtures=8`. OpenMatchday checked 38 eligible league folders but returned 0 fixtures for that date; all 8 returned European rows had form, but 0 had Elo, true xG, lineups, injuries, or bookmaker odds. The aggregator is operational, but its coverage is not sufficient to claim full European domestic tier-1/2 coverage.
- The next scheduled batch at 15:00 Brussels must confirm that v243 calls v62 without 401 and logs `public_source_error=null`. Do not manually bypass cooldown or claim the new call path E2E-tested before that scheduled run.
- Historical 500s from Nov 16 came from old Edge versions 217/218 and included invalid cron token and permission denied for `moneyball_cron_owner_id`. They are not evidence of a current v243 failure; continue monitoring current versions separately.

## Statistics screen React hook-order hardening — 2026-11-17

- Static component review found `Statystyki` returned early for pending/error states before calling `useMemo` later in the function. This could change hook count between the initial loading render and the loaded render.
- Moved the memoized match index and safe empty-data defaults above all early returns. This preserves stable hook order while keeping the existing loading/error UI and statistics calculations.
- Commit: `e5fe44f5f61072c59603168694b12bfaaa3dc922`.
- Source was fetched back from GitHub and the hook now executes unconditionally before loading/error branches. Existing Vercel status reports a build-rate-limit failure; it does not confirm or refute the Cloudflare Worker deployment. No CI SUCCESS or Cloudflare deployment for this commit is confirmed yet.


## 2026-11-17 08:12–08:18 Brussels — independence, stake consistency and backend audit

### Independent application architecture — confirmed
- User reiterated that the application must be a separate, self-operating product. The requirement means: its own frontend/codebase/release URL on the existing Cloudflare Worker; no Lovable/no-code builder, no Vercel, no TEST deployment, no second app or second database, and no need to visit Supabase UI for ordinary use.
- The app's own backend remains the existing Supabase project `gzgeklcukrclgwbsmbsp` for Auth and Postgres. This is a standalone web product backed by its own Cloudflare Worker + existing Supabase project, not an offline/no-backend application.
- Added `docs/PROJECT_CONTEXT_INDEX.md` as a short durable index of relevant project conversation history, constraints, chronology and open work. Continue to read it together with this file and `PROJECT_MEMORY_AND_REGRESSION_LOG.md` before any new session/task. Do not claim access to every raw chat transcript; the index and project ledgers preserve the relevant decisions and verified work.
- README updated to make this independent architecture explicit.

### MoviOdds no-key guard
- `supabase/functions/moneyball-movi-odds-sync/index.ts` commit `08592e9dbd6c69e1c436d09773fed0b46eb2209b`: after validating the private cron token, if `MOVIODDS_API_KEY` is absent, return HTTP 200 with `ok:true, skipped:true` and an explicit reason, without calling MoviOdds or writing/deleting any odds.
- GitHub checks for that commit: Moneyball validate SUCCESS, GitHub deploy SUCCESS, Cloudflare Worker build SUCCESS. Supabase Edge Function is ACTIVE v7, `verify_jwt=false`.
- Live GET health returned `key_configured:false`, which confirms the no-key environment. The POST skip branch is deployed but was not directly exercised because the private cron token is not exposed to this audit. No fake odds were inserted.
- Previous MoviOdds 500s were from v5 on 16 Nov; v6 GET health returned 200. v7 now avoids the unnecessary provider request when no key exists.

### Fixed €4 stake — database and UI mismatch repaired
- Live schema audit found `public.predictions.stake` defaulted to `5.00`, even though the current product rule is €4 for newly selected singles and new coupons. The earlier 5 EUR migration had never been aligned with the newer 4 EUR application logic.
- Applied Supabase migration `20261117071516_align_moneyball_pick_stake_defaults_to_four_eur`: changed only the default to 4.00, aligned `moneyball_coupon_default_stake()` fallback to 4.00 and updated column comments. Verified live `information_schema.columns.column_default = 4.00`. No existing rows were updated.
- Added the exact migration file to the repo: `supabase/migrations/20261117071516_align_moneyball_pick_stake_defaults_to_four_eur.sql`.
- UI commit `2999e5efe8093dd82130464da3ae4ee542326f57`: manual promotion from ODRZUCONY to WYBRANY sets stake 4 and recalculates potential gross return from the stored odds.
- UI commit `26c790e0205a5dcde7e24064811b27cecf05c585`: manual creation sets stake 4; changing an old rejected pick to selected sets 4; editing an already selected historical pick preserves its existing stake. Potential return is recalculated only for a selected pick with odds >1.
- The newer combined branch commit `d521581b374fe77ba504a424bece485c768ad32d` includes these changes and the migration. Its CI validation completed SUCCESS (tests, Deno checks, TS, build); its Cloudflare deploy was still in progress at 08:17 Brussels. The subsequent context-index commit `26978d1b20de475269b3fe98864ba155f0e8e341` triggers a fresh production workflow; recheck the exact latest commit before claiming deployment.
- Live audit found 18,935 prediction rows. The 13 selected rows with stake 0 are old 16 Nov UEFA Nations League test picks (outside current domestic-league scope), with stored profit/loss 0; 17 selected rows with stake 5 are historical picks created 13–16 Nov. Coupons include old 5 EUR history and current 4 EUR records. Do not backfill/rewrite any of these historical records. The UI now sets 4 EUR for new promotions.
- Do not report E2E stake workflow complete until a newly created/promoted 4 EUR pick is tested through odds → settlement → stats and a new coupon is checked through ledger. Do not create fake production bets or fixtures for this test.

### Supabase security / performance advisor audit
- Project status ACTIVE_HEALTHY; health advisor returned no lints.
- Security advisor: five tables have RLS enabled and zero policies: `match_result_sources`, `moneyball_password_recovery`, `moneyball_prediction_scan_state`, `moneyball_reschedule_sync_state`, `project_work_log`. Live privilege check confirms anon/authenticated have no SELECT and service_role does. This is intentional service-only isolation, not a missing public policy; do not add permissive policies.
- Remaining security warnings: leaked-password protection is disabled; `pg_net` extension is in `public`. These require careful project-level/configuration work; no unsafe changes made.
- Performance advisor reports 24 unused indexes. Do not drop them based on one snapshot: many are newly added for query paths, and deleting them without representative production load/EXPLAIN evidence can reintroduce timeouts. Health advisor has no issues.
- Keep security/performance warnings in the open-work register and re-audit after stable workload.

### External technical references checked
- Supabase Authorization headers: https://supabase.com/docs/guides/functions/auth-headers
- Supabase Securing Edge Functions: https://supabase.com/docs/guides/functions/auth
- Supabase database indexes: https://supabase.com/docs/guides/database/postgres/indexes
- Cloudflare Workers deployment: https://developers.cloudflare.com/workers/wrangler/commands/workers/


## Release verification — 2026-11-17 08:19 Europe/Brussels

- Latest main commit at verification: `86874887068d9b8052df10fe547f08aab4f6d14a`.
- GitHub Actions Moneyball validate completed SUCCESS: run `44037653263` (Deno Edge Function check, tests, TypeScript, build). Cloudflare deploy completed SUCCESS: run `44037653210`. This is the first confirmed Cloudflare release containing the €4 database/UI changes, statistics scope/hook fixes, MoviOdds v7 no-key guard source changes in repo, and project context index.
- Post-deploy public smoke test: Worker root page HTTP-success and displays MONEYBALL GLOBAL 2.0 / €4; `/login` renders the login form; `/panel` returns `login_required` for unauthenticated access. This confirms public shell, login route and protected-route gate only. Authenticated click-through/E2E is still untested.
- Supabase current active versions: `moneyball-public-sources v62`, `moneyball-predict v243`, `moneyball-movi-odds-sync v7`; the latter's health endpoint reports `key_configured=false`. The 15:00 Brussels scheduled scan is still required to prove the v243→v62 service call has `public_source_error=null` and no 401.
- Supabase advisors were rerun after the migration. Health: no lints. Security warnings unchanged (five service-only RLS tables with no policies, pg_net in public, leaked-password protection disabled). Performance: 24 unused-index INFO findings. No unsafe policy or index changes were made.
- Continuity: existing daily audit automation `6afbeb034e4c81919dd6ad7d554497e0` was updated to read `PROJECT_CONTEXT_INDEX.md`, `PROJECT_STATE.md`, `PROJECT_MEMORY_AND_REGRESSION_LOG.md`, README and recent MAIN state before every run, recover prior project decisions when available, and avoid repeating completed work. It remains daily 08:15 Europe/Brussels, next run 18 Nov 2026.
- Project remains IN PROGRESS until the authenticated user workflows and next scheduled import are verified. No production fixture/pick/coupon was fabricated to test finance.


## Free-source coverage verification — 2026-11-17 08:20 Brussels

- Cross-checked the low 17 Nov domestic fixture count against additional public sources before treating it as an import defect:
  - OpenFootball football.json current 2026/27 directory exposes only eight league files: England tiers 1 and 2, Germany tier 1, Spain tier 1, France tier 1, Italy tier 1, Netherlands tier 1, Portugal tier 1. It does not provide broad Europe-wide second-tier coverage. The checked 2026/27 files had no fixtures dated 2026-11-17. The project FAQ explicitly warns upstream Football.TXT is not automatically updated daily; football.json refreshes its mirror daily but cannot guarantee fresh upstream content. Use only as a low-priority schedule fallback with source freshness metadata, never as a live status/odds/xG source.
  - TheSportsDB free v1 documentation states shared public key 123, 30 requests/minute and endpoint-specific caps; `eventsday` has a free limit of 3. A direct 2026-11-17 soccer day request returned exactly 3 UEFA Nations League events (Wales–Portugal, Denmark–Norway, Ukraine–Georgia), not domestic league fixtures. It is unsuitable as a full global fixture source under free limits. It remains useful for selected result enrichment only.
  - OpenMatchday's 75 competitions / daily CSV data is free for non-commercial use; current project parser checked 38 eligible EU tier-1/2 folders and returned no fixture for 17 Nov.
  - FootyNomad returned two eligible domestic fixtures for 17 Nov. Because this date is within a national-team window and independent sources checked also show no major top-tier fixtures, the two domestic matches may be a legitimate sparse day. Do not inflate counts with UEFA/national-team/cup/out-of-scope fixtures. Keep a coverage warning and continue scheduled audits for missed domestic leagues.
- Source references:
  - OpenFootball Europe datasets: https://github.com/openfootball/europe
  - OpenFootball football.json and update caveat: https://github.com/openfootball/football.json
  - OpenMatchday coverage and license: https://github.com/oladeeayo/open-matchday
  - TheSportsDB official free API limits and schedule docs: https://www.thesportsdb.com/API.php and https://www.thesportsdb.com/docs/api
- No new fixture adapter was added: current source checks do not justify an unverified feed integration.


## 2026-11-17 08:33 Brussels — single pick, coupon integrity, ledger and runtime performance

### Single-pick save flow restored
- Found a genuine dead-end: Mecze.tsx exposed saveSingleBet and passed targetLegs:1, but saveCouponBatch rejected every target except 3; the database trigger also unconditionally forced 3 legs. The UI also omitted recordStake:true, so pending single stakes would not immediately appear in the bankroll.
- Fixed src/lib/coupons.ts to accept only 1 or 3 legs (the existing validateBatch validates exact size, >75% probability, unique matches, and fresh confirmed odds for MAIN/MEGA/EXTRA).
- Fixed src/routes/_authenticated/mecze.tsx to save single picks as MAIN with exactly 1 leg, EUR 4 stake, fresh odds, and recordStake:true.
- Added a unit test for one-leg validation and mandatory real odds.
- Applied migration 20261117073215_allow_four_euro_main_single_pick_coupons: database trigger now permits target_legs=1 only for coupon_type MAIN; all coupon types may use 3 legs; every new coupon remains fixed at EUR 4. The existing moneyball_reconcile_coupon_finance and moneyball_coupon_finance_summary already correctly support both 1- and 3-leg coupons.
- Verified with production rollback-only SQL integration tests:
  - MAIN single: inserted one leg, forced stake EUR 4 even when test supplied EUR 5, settled won, wrote exactly one stake EUR 4 and one return EUR 7.20 at odds 1.80; all test writes rolled back.
  - Three-leg MAIN: three distinct matches, odds 1.10 × 1.20 × 1.30, settled won, wrote exactly one stake EUR 4 and one return EUR 6.86; all test writes rolled back.
  - Duplicate-match insertion into the same coupon was rejected by the database unique index; test writes rolled back.
  - Verified zero test coupon, leg or ledger rows remained after both tests.
- Production code commit 16348bb506953e70891d57901372023f8034e5d4: Moneyball validate SUCCESS (Deno Edge checks, tests, TS, build), GitHub Cloudflare deploy SUCCESS, Cloudflare Workers Build SUCCESS.
- Post-deploy Worker smoke: root 200 and title MONEYBALL GLOBAL 2.0, /login renders login form, /panel returns login_required unauthenticated. Root 98ms, login 75ms in this smoke. Authenticated UI click-through still not tested.

### Coupon and bankroll audit — corrected SQL fan-out false alarm
- Initial aggregate joined coupon_legs and bankroll_transactions directly (two one-to-many tables), inflating counts. This was a query fan-out error, not duplicate production data. No data was modified.
- Re-ran with separate pre-aggregated CTEs. Current 3-leg MAIN coupons each have exactly 3 legs, 3 distinct matches/predictions, one stake transaction and one return transaction. The single-pick historical MAIN coupon has exactly 1 leg, one stake and one return. No duplicate coupon-match groups and no null match IDs before the new constraint.
- Current EUR 4 three-leg coupons: #1 stake 4 / return 4.36; #2 stake 4 / return 6.07. Historical EUR 5 records and zero-stake TEST records remain unchanged.
- Bankroll: 9 transactions; initial deposit EUR 91.60, total stakes EUR 23.00, total returns EUR 15.68; balance EUR 84.28. Window-function audit found 0 balance_after mismatches. No duplicate stake/return transaction per coupon; existing unique indexes remain in place.
- One old test coupon MONEYBALL AUTO TEST 2026-11-12 is marked won but has no odds/potential return; finance summary correctly treats its payout as incomplete. It is a historical TEST record, not a real bet. Preserve it and do not invent a payout.

### Coupon leg database integrity
- Existing code-level validateCoupon already rejected duplicate matches, but database lacked a matching invariant.
- Applied migration 20261117072931_enforce_unique_match_per_coupon_leg: coupon_legs.match_id is now NOT NULL and unique index coupon_legs_unique_coupon_match_idx(coupon_id,match_id) prevents the same match appearing twice in one coupon. Existing data had 0 null match IDs and 0 duplicate coupon/match groups. No rows changed.
- The table already restricts leg_number to 1–3 and unique (coupon_id,leg_number), so at most 3 legs can exist; finance RPC leaves incomplete coupons pending when actual leg count differs from target.

### Results-sync performance optimization (v72)
- Commit 7f0cdffc2b7997da986229432ff341c4a712060c parallelized independent timed-match and date-only PostgREST reads in both the discovery and alternate-results paths.
- Deployed moneyball-results-sync v72. Three observed HTTP 200 runtime samples: 5.268s (reschedule lease due), 3.887s and 4.379s (reschedule skipped). No errors; alternate feed matched 3 observations and financial reconciliation checked 7 coupons with 0 failures.
- Before fix v71 (24h): median 4.594s, p95 8.76s, max 13.55s. Internal discovery improved from 2.273s sequential to 0.113–0.134s parallel; main match load observed 0.269–0.736s. Overall sample is still small; continue monitoring, do not claim total latency solved.

### Remaining
- Authenticated production UI E2E is still outstanding: save single → verify pending bankroll stake → settle → verify return/profit and statistics; save 3-leg MAIN → verify settlement. Database rollback-only tests prove SQL triggers/RPC, not browser interaction.
- Next scheduled scan at 15:00 Brussels must verify moneyball-predict v243 calls moneyball-public-sources v62 with no 401 and public_source_error=null.
- Continue monitoring European domestic tier 1/2 feed coverage, fresh real bookmaker odds, true xG and confirmed lineups.
- Security warnings remain: leaked-password protection disabled; pg_net extension in public. RLS service-only tables have no policies and no anon/authenticated SELECT; keep them private.


## Final single-flow guard verification — 2026-11-17 08:42 Brussels
- A follow-up frontend guard was added so target_legs=1 is accepted only when coupon_type=MAIN, matching the database trigger. Commit 2044f44 initially failed TypeScript because the guard referenced an out-of-scope couponType variable; CI correctly caught TS2304 before deployment. Fixed immediately to options.couponType in commit a5eb5dbfbd1f6b682aa198aeebb1b8ba10c12d2c.
- Final checks for a5eb5db: Deno Edge type-check SUCCESS, 67/67 unit tests SUCCESS, TypeScript SUCCESS, build SUCCESS, GitHub Cloudflare deploy SUCCESS, Cloudflare Workers Build SUCCESS.
- Post-deploy production smoke: root page and login page both load; /panel correctly requires login when unauthenticated. This confirms the latest deployed frontend shell and route guard. Authenticated workflow remains pending.
- Existing daily audit automation 6afbeb034e4c81919dd6ad7d554497e0 was updated again at 08:41 Brussels: explicitly distinguishes MAIN single target_legs=1 from 3-leg AKO, verifies recordStake=true, one stake/one return, database unique match guard, and avoids SQL join fan-out by pre-aggregating legs and ledger separately. Schedule remains daily 08:15 Europe/Brussels; next run 18 Nov 2026.


## Results-sync v72 follow-up sample — 2026-11-17 08:45 Brussels
- Fourth observed v72 production request returned HTTP 200 in 3.249s.
- Reschedule reconciliation skipped in 80ms; parallel discovery 207ms; ESPN selection 53ms; TheSportsDB 22ms; OpenMatchday 67ms; alternate total 353ms; main match load 343ms; financial reconciliation checked 7 coupons in 128ms with 0 failures.
- 173 FootyNomad fixtures fetched, 3 alternate observations matched/persisted, 0 results matched/saved and 0 predictions/coupon legs settled. No error; absence of settlement reflects no new verified result for the currently due matches, not a failed sync.
- This is a fourth sample only; retain monitoring and compare p50/p95 after a full 24h on v72.

## Production repair checkpoint — 2026-11-17 08:15–08:30 UTC

### Source authorization and prediction scan
- Root cause of the two public-source HTTP 401s at 07:00:05 UTC was Supabase rejecting conflicting API keys: apikey used the publishable key while Authorization carried a secret key. The final fix in commit bb9bf0d4d569319f262501c71df925558ce35a75 explicitly sends matching keys in both headers from the server-side moneyball-predict function. Supabase Edge Function version 245 deployed.
- Direct pg_net request with the exact matching headers returned HTTP 200, source_count=4, raw_fixtures=11, european_fixtures=8, and form coverage for 8/8 fixtures. After the fix, scheduled_import logged public_source_error=null.
- Manual prediction scan previously paginated raw matches before eligibility filtering. The two eligible fixtures were at raw row positions 80 and 94 of 99, so the first 8 pages were empty and the client had to traverse out-of-scope rows.
- Added owner-scoped RPC moneyball_manual_prediction_scan_page(date, integer, integer) in migration 20261117090000_add_authenticated_manual_prediction_scan_page.sql (commit 9d9c621ed2f59679877becb2ab17e232f6fa2cb9). Manual branch in moneyball-predict now uses this RPC (commit bf4a797f91649ee34f51aa6cf274add939969b66); Supabase Edge Function version 246 deployed.
- RPC test with the actual owner context returned 2 rows, count=2, has_more=false. Cross-owner test returned 0 rows. RPC does not accept owner_id from the client and derives it from auth.uid().
- Re-run of today's scheduled scan on version 246 completed successfully: matches=2, predictions=24, updated=24, covered=2, missing=0, selected=0, couponCreated=false. Import metrics: feed_rows=2, public_rows=8, eligible_rows=2, inserted=0, skipped_existing=2, feed_error=null, public_source_error=null. Next scheduled scan remains 15:00 Europe/Brussels.

### Scope predicate and regression fixes
- Shared eligibility helper did not reject named reserve teams such as Real Madrid Castilla, Celta Fortuna, Valencia Mestalla, Betis Deportivo and Sevilla Atletico. Added these exclusions to moneyball_is_eligible_european_match in migration 20261117093000_exclude_named_reserve_sides_from_shared_eligibility.sql (commit 264726ce3ef40c04b3f2b03a8cb4ae74f5c30539).
- SQL alias audit found a prefix-match bug: NB III could match the NB I/NB II aliases in moneyball_is_european_top_two_league. Added a negative rule for roman numeral tier III+ aliases in migration 20261117094000_exclude_hungarian_third_tier_nb_iii.sql (commits d42089df130bbab04f84af35fe3ff6783fe58383 and cdd5be949dbe8ac4b2ba943f5c96f097a12e2722).
- Regression checks: NB I and NB II remain allowed; NB III, NB IV and Romania Liga III are rejected. Named Spanish reserve teams are rejected by the shared helper. The 100+ tested expected European tier-one/tier-two labels remained accepted; issue #77 remains open pending the complete source-catalogue comparison.
- Frontend regression tests for NB I/II vs NB III/IV and named reserve teams added in commit e82719edd24d9fcdf8cc7953ad83e76dd8380632.

### Coupon finance and bankroll audit
- Finance summary previously counted a zero-stake test coupon with unknown odds as an incomplete financial settlement. Migration 20261117100000_ignore_zero_stake_coupons_in_finance_summary.sql (commit 5658bacaeb8079df9e691635aee523286010f39b) now treats stake=0 as payout=0 for financial aggregation.
- Finance summary now has one incomplete historical coupon, not two: a 5 EUR test coupon marked won but with no recorded odds/potential return. Do not invent or backfill a payout without verified historical odds.
- Ledger audit: opening deposit 91.60 EUR, total stakes 23.00 EUR, recorded returns 15.68 EUR, current ledger balance 84.28 EUR; no duplicate coupon transactions and no balance_after mismatches. The incomplete historical 5 EUR coupon has no recorded return, so final historical net remains incomplete. New coupons retain the 4 EUR rule; historical 5 EUR stakes are not rewritten.

### Production verification and remaining blockers
- GitHub CI run 44046719711 and Cloudflare deploy run 44046719759 for commit e82719ed: SUCCESS.
- Public Worker root and /login load. /panel correctly returns login_required to an unauthenticated browser; no authenticated user session was available, so logged-in UI/E2E is still unverified.
- Production logs 00:00–09:00 UTC: moneyball-predict v246 7 requests, all HTTP 200 (avg 2.76s, p95 7.06s, max 9.17s); moneyball-results-sync v72 13 requests, all HTTP 200 (avg 5.05s, p95 7.87s, max 8.83s); moneyball-free-feed v42 14 requests, all HTTP 200; moneyball-public-sources v62 10 requests, all HTTP 200; MoviOdds v7 5 requests, all HTTP 200/skipped because no key. The two 401s occurred before the auth fix at 07:00:05 UTC; no v246 public-source 401 or 5xx was observed in the post-fix scan.
- Today's Brussels scope: FootyNomad reports 173 total fixtures; DB contains 99 rows for today, only 2 meet the actual Europe domestic senior men's tier 1/2 rule. The other source entries include international competitions, cups, youth, reserves and lower tiers. Do not treat 173 as 173 eligible fixtures.
- Fresh odds remain unavailable: 0 active provider_odds records in the last 6 hours; latest stored MoviOdds capture 2026-11-16 02:11:13 UTC. MoviOdds requires an API key and Bwin partner API access is restricted. Do not use stale, synthetic or non-Belgian prices as current bookmaker odds. MAIN/MEGA/EXTRA remain blocked until a verified current odds source is available.
- Do not close issue #77, claim full league coverage, or declare the complete project finished. No Vercel/TEST deployment, no historical data deletion, no real-money betting.

## Statistics performance and financial-field repair — 2026-11-17 08:32–08:38 UTC

- Statistics page previously fetched all 2,596 historical match rows, all coupons/legs, then active-model predictions in multiple per-match-ID chunks. The page needed only eligible European senior tier 1/2 matches and active-model predictions.
- Added owner-scoped SECURITY DEFINER RPC moneyball_statistics_page_data() in migration 20261117103000_add_owner_scoped_statistics_page_rpc.sql; then compacted its JSON payload in 20261117104500_compact_statistics_page_payload.sql and included the rationale required by the detail drawer in 20261117110000_include_rationale_in_statistics_payload.sql.
- The RPC returns only eligible matches, active MONEYBALL GLOBAL 3.8/MANUAL predictions, coupons whose every leg belongs to an eligible match, and those legs. It also joins verified match_results for home_score/away_score. It includes stored prediction stake, potential_return, profit_loss and rationale, but omits bulky note/data_coverage metadata.
- Owner-context SQL test: 374 eligible matches, 1,321 active predictions, 1 scoped coupon, 3 legs; JSON payload 798,520 bytes. The initial compact payload without rationale was 598,586 bytes. Earlier broad payload was 5,185,440 bytes. Final payload is about 84.6% smaller than the broad version and returned in about 1.7 seconds in the SQL test.
- Security tests: anon/public do not have EXECUTE; authenticated does. A different owner UUID receives 0 matches, 0 predictions, 0 coupons and 0 legs.
- Frontend db.ts now uses the single RPC. Statistics types are narrowed to the exact fields used by the page. schema.ts adds predictions.stake/potential_return/profit_loss and coupon_legs.match_id to canonical read columns; coupon-leg adapter preserves the database match_id. Stats page now receives verified scores and actual stored stake/P&L rather than defaulting to 4 EUR when historical stake differs.
- Regression tests added in src/lib/schema.test.ts. The pre-existing schema contract test was updated because coupon_legs.match_id became canonical in migration 20261117072931. Type-check initially caught that the stats detail drawer also renders prediction.rationale; the RPC and StatisticsPrediction type were corrected to include it.
- Final code commit 99b90fa73580bff38750fa46358d896680abe705: CI run 44048281991 SUCCESS; Cloudflare deploy run 44048281920 SUCCESS. Earlier intermediate CI failures were corrected; do not treat them as current failures.
- Production root and /login smoke test succeeded after deployment; /panel remains login-protected. No authenticated UI session was available, so the statistics page itself has not been clicked through in a logged-in browser.
- Remaining full-history operations: bankroll page reads its small ledger/coupon tables; saveCouponBatch, cancelCoupon and client settlement reconciliation still read the full bankroll ledger. Current ledger has 9 transactions and 9 coupons. Do not refactor financial settlement/cancellation without a rollback-only regression test; the existing server-side moneyball_reconcile_coupon_finance RPC is service_role-only and must not be called directly from the browser.

### Current unresolved blockers remain
- The 15:00 Europe/Brussels scan still needs its post-run audit.
- Issue #77 remains open pending a complete country-by-country FootyNomad catalogue comparison and authenticated MAIN UI verification.
- Fresh odds are still unavailable without an approved no-key source or user approval for a free provider key. MAIN/MEGA/EXTRA remain blocked; no stale or synthetic prices.
- One historical 5 EUR TEST coupon marked won still has no recorded odds/payout; keep it financially incomplete rather than inventing a return.
- Project is not complete. Do not deploy Vercel or TEST.

## Atomic coupon finance, exact odds and source research — 2026-11-17 08:45–08:52 UTC

### Owner-scoped financial operations deployed
- Migration 20261117084010_owner_scoped_coupon_finance_rpcs created:
  - `moneyball_reconcile_coupon_finance_for_owner(p_coupon_id)`: authenticated owner check, then invokes the existing service-role-only reconciliation function.
  - `moneyball_cancel_coupon_for_owner(p_coupon_id)`: atomic owner-scoped cancellation, voids legs, refunds an existing stake once, and rebuilds ledger balances in one transaction.
- Frontend `settlement.ts` no longer fetches the full bankroll ledger and recalculates every row after settlement. It calls the owner-scoped reconciliation RPC after leg updates.
- Frontend `coupons.ts::cancelCoupon` now calls the atomic cancellation RPC instead of downloading all coupons, legs and transactions and updating balances client-side.
- Security: authenticated can execute both wrappers; anon cannot. Cross-owner calls to both wrappers were tested and denied.
- Rollback-only SQL test passed: pending 3-leg coupon → won; repeated reconcile creates exactly one stake and one return; cancellation refunds exactly once; ledger balance is rebuilt. Test coupons/transactions were rolled back and confirmed absent afterward.

### Exact odds and payout calculation
- Migration 20261117084525_align_coupon_odds_precision_and_payout aligns the reconciliation function with the finance summary: combined odds stored/displayed to 3 decimals; payout is calculated from the unrounded product of individual leg odds and rounded only to cents.
- Migration 20261117084559_handle_void_legs_in_coupon_price_trigger makes the coupon-price trigger treat void legs as odds 1.00 and use the same exact payout rule.
- Frontend `totalOdds` and `effectiveOdds` now use 3-decimal combined odds. `couponPayout` calculates stake × exact active-leg odds, then rounds the cash return to cents.
- Regression case: 1.100 × 1.182 × 1.167 = 1.517 displayed odds; 4 EUR stake pays 6.07 EUR, not 6.08 EUR. Both SQL rollback-only tests and the new domain unit test cover this.
- Price-trigger rollback test passed: inserting the three legs immediately stores combined_odds=1.517 and potential_return=6.07.
- This fixes the former one-cent mismatch between the client calculation and the database finance summary.

### Current bankroll / finance snapshot after all rollback tests
- 9 bankroll transactions, 9 coupons, latest balance_after = 84.28 EUR. All rollback-only tests left production balances and records unchanged.
- Finance summary: all history count=7, stake=23 EUR, payout=15.68 EUR, incomplete=1, net=NULL. Two zero-stake legacy test coupons are excluded from financial totals.
- Week: count=3, stake=13 EUR, payout=15.68 EUR, net=+2.68 EUR.
- MAIN: 1 coupon, stake=5 EUR, payout=5.25 EUR, net=+0.25 EUR.
- TEST: 6 coupons, stake=18 EUR, payout=10.43 EUR, incomplete=1; net remains NULL because historical coupon `MONEYBALL AUTO TEST 2026-11-12` is marked won but has no odds/payout. Do not invent a payout or rewrite historical stake.

### Public odds-source research — no compliant replacement found
- Tested TipsAudit's public `GET /api/v1/predictions` from production Supabase via `net.http_get`; HTTP 200, generated_at 2026-11-17 08:48:39 UTC, 292 upcoming matches, 284 fresh fair-price records, 3 soft-value quotes.
- Today's 9 entries were one Ukraine Persha Liga reserve-side fixture and eight UEFA Nations League matches; none matched our domestic European senior tier 1/2 scope. The only today's soft quote was 1xBet (not a Belgian bookmaker) and only a 0.64% monitor signal. The API provides mainly 1X2 fair odds, not a complete current Belgian bookmaker board for 1X2/DC/GOALS.
- Official TipsAudit terms say free without API key, 60 requests/minute, ~5-minute prediction refresh, but require visible attribution. It is potentially a secondary 1X2 fair-market benchmark only, not a bookmaker price source and not sufficient for coupons.
- A Flashscore-derived Apify actor advertises no key/login but charges from $0.79 per 1,000 matches; it is paid and scrapes Flashscore, so do not use under the user's no-paid-source constraint without explicit approval.
- football-data.co.uk is historical, not a live bookmaker feed, and its terms are not suitable for automated app scraping. Bwin partner API still returned 403/partner access required; MoviOdds returned 401 without a key.
- Therefore there is still no verified free, no-key, permitted source covering the required Belgian bookmaker prices and markets. MAIN/MEGA/EXTRA must remain blocked when prices are not fresh; never substitute fair odds, old detected prices or synthetic prices for current bookmaker odds.

### Deployment / remaining verification
- Latest commit: ee8e6eb1 (odds precision and void-leg trigger). GitHub CI run 44049531490 SUCCESS; Cloudflare production deploy run 44049531394 SUCCESS.
- Production Worker root and login were reachable after the earlier frontend deployment; /panel remains login-protected. No authenticated browser session was available, so do not claim logged-in end-to-end UI verification.
- Latest current balance remains 84.28 EUR. The project is not complete.

### Remaining blockers
1. Verify the 15:00 Europe/Brussels scan and its source/error/prediction counts.
2. Keep issue #77 open until the full country-by-country FootyNomad tier 1/2 catalogue and authenticated MAIN UI have been verified.
3. Find a compliant fresh odds source or obtain explicit approval for a free key/paid feed. Until then no MAIN/MEGA/EXTRA coupon from stale prices.
4. Complete authenticated end-to-end scan → coupon → result → bankroll → statistics test in the user's existing session.
5. Remaining small full-table reads are limited to Bankroll display and saveCouponBatch balance lookup; settlement and cancellation no longer read the full ledger.

## European league catalogue and eligibility regression audit — 2026-11-17 10:01 Europe/Brussels

### Source catalogue evidence (not a completion claim)
- UEFA's official association directory lists 55 member associations: https://www.uefa.com/nationalassociations/
- OpenMatchday 2026/27 LEAGUE_INDEX contains 48 tier-1/tier-2 rows globally, of which 38 are European domestic rows across 29 UEFA member countries (28 tier-1 rows and 10 tier-2 rows; Ireland appears as tier 2 only). It is free/no API key and updated daily, but its README limits the compilation to informational non-commercial use with attribution; it is not live and has no xG, lineups, injuries or odds: https://github.com/oladeeayo/open-matchday
- FootyNomad's current /browse snapshot exposed 13 European country sections and 26 tier-1/tier-2 competition labels. All 13 are within OpenMatchday's 29-country set. The same-day /fixtures/2026-11-17 page reports 173 matches across 20 countries and includes two Northern Ireland Championship fixtures, although Northern Ireland is absent from the visible /browse country list. Treat this as a directory inconsistency; do not treat /browse as a complete authoritative country catalogue.
- ESPN's current domestic league code list covers 16 countries, all already represented in OpenMatchday's 29-country set; it adds no new country coverage. OpenLigaDB adds Germany only. TheSportsDB did not add a new domestic tier-1/tier-2 country in the tested day sample.
- Current combined source evidence: at least one national domestic tier-1 or tier-2 source is visible for 30/55 UEFA associations; tier 1 for 28, tier 2 for 19, and both tiers for 17. This is catalogue evidence, not proof of full fixture availability or complete coverage of both tiers in all 30 countries.
- 25 UEFA associations have no verified tier-1/tier-2 national domestic fixture source in the current source catalogues: Albania, Andorra, Armenia, Azerbaijan, Belarus, Bosnia and Herzegovina, Bulgaria, Estonia, Faroe Islands, Georgia, Gibraltar, Hungary, Iceland, Israel, Kosovo, Latvia, Liechtenstein, Lithuania, Luxembourg, Malta, Moldova, Montenegro, North Macedonia, San Marino and Serbia.
- OpenFootball Europe has current 2026/27 text files for Czechia, France, Greece, Netherlands, Portugal, Scotland, Switzerland and Turkey; these countries are already represented by OpenMatchday, so this snapshot adds no new country coverage. The football.json mirror's latest commit was 2026-09-22 and is too stale to trust as a current-day source without a freshness check: https://github.com/openfootball/europe and https://github.com/openfootball/football.json
- On 2026-11-17, moneyball-public-sources returned 11 raw fixtures, 8 classified as European and 8 unique. The 8 European fixtures were UEFA Nations League/international fixtures, not domestic leagues. OpenMatchday checked 38 European competitions and returned 0 fixtures; ESPN returned 8 international fixtures; OpenLigaDB returned 0; TheSportsDB returned 3 non-qualifying events. The public-source aggregator's european_fixtures field is not the same as domestic tier-1/tier-2 eligibility.
- Production DB day snapshot: 110 rows across sources, 2 pass the shared domestic senior-men tier-1/tier-2 predicate, 1,321 active model predictions. The 99 FootyNomad rows include 2 eligible Northern Ireland Championship matches and 97 out-of-scope rows retained for history/audit; do not delete them.
- The 13 FootyNomad browse countries and 26 league labels were tested against production SQL. Before this repair, three false positives passed: Italy 'Serie D - Championship Round' (4th tier matched generic 'championship'), Sweden 'Damallsvenskan' (women's league matched the 'allsvenskan' substring and the name was not recognized by the importer gender detector), and England 'Premier League - Summer Series' (special exhibition matched generic 'premier league').

### Scope-filter repair and regression results
- Code commit b02709f63e4b141ada5fb025b8b30a1b3f1ed9e9 updated src/lib/domain.ts, src/lib/domain.test.ts, supabase/functions/footynomad-sync/index.ts, supabase/functions/moneyball-free-feed/index.ts and supabase/functions/moneyball-public-sources/index.ts. It explicitly rejects Serie D, Damallsvenskan, WSL/Liga F and Summer Series, and recognizes those women's league labels in importer gender detection.
- Migration file supabase/migrations/20261117124000_exclude_serie_d_womens_and_summer_series.sql (migration applied successfully; migration-file correction commit f15a2a985e30b6e2c85f0ae60562a73ebe2b7971) updates production moneyball_is_european_top_two_league and moneyball_is_eligible_european_match with the same exclusions.
- SQL regression test: 12/12 cases passed. Valid controls retained: Italy Serie A/B, England Premier League/Championship, Sweden Allsvenskan/Superettan, Belgium Jupiler/Challenger Pro. All three false positives now return false from both production predicates, including Damallsvenskan when gender is NULL.
- Re-evaluating all 634 FootyNomad browse labels now leaves exactly the expected 26 accepted tier-1/tier-2 labels across the 13 country sections; the three false positives are no longer accepted.
- Production Supabase Edge Functions deployed with JWT settings preserved: moneyball-public-sources v63 (verify_jwt=false), footynomad-sync v87 (true), moneyball-free-feed v43 (true). Post-deploy public-source v63 logs: 3 HTTP 200 calls in 2.375s, 3.873s and 3.965s; no error. footynomad-sync v87 and moneyball-free-feed v43 have not yet been exercised by a post-deploy scheduled import; verify at the next 15:00 Europe/Brussels scan.
- GitHub CI run 44051320905 SUCCESS and Cloudflare Worker deploy run 44051320954 SUCCESS for commit f15a2a985e30b6e2c85f0ae60562a73ebe2b7971. Earlier intermediate deploy runs were cancelled because a newer commit superseded them; final run is SUCCESS.
- Production Worker root and /login load. /panel correctly returns login_required without a user session; authenticated UI verification remains outstanding.
- Finance rollback-only integration test passed after the new owner-scoped RPC changes: 3-leg coupon at EUR 4, odds 1.50×1.60×1.55 = 3.72, potential return/payout EUR 14.88, one stake and one return only, repeat reconciliation idempotent, cancellation refunds EUR 4 and rebuilds the same ledger balance. Transaction rolled back: 0 test coupons and 0 test transactions remain. Real ledger remains EUR 84.28 with 9 transactions and 9 coupons.

### Remaining blockers and next steps
1. Keep issue #77 OPEN. Build a source-by-source, country-by-country catalogue for the 25 missing associations and add only verified, current, legally usable no-key feeds. Do not invent fixtures or infer a league from country membership.
2. Verify the 15:00 Europe/Brussels scan after Edge Function versions 87/43/63: importer errors, source counts, eligible matches, predictions, deduplication and result sync.
3. Complete authenticated MAIN UI E2E in an existing user session. No password or fabricated identity.
4. Fresh Belgian bookmaker odds remain unavailable from current no-key sources. Do not create MAIN/MEGA/EXTRA from stale/fair/synthetic odds; no real-money betting.
5. Project is not complete. Do not close issue #77, deploy Vercel/TEST, delete historical rows or rewrite historical finance.

## Football Charts provider evaluation and restricted fallback — 2026-11-17 10:20 Europe/Brussels

### Provider facts verified
- Official docs: https://www.football-charts.com/developers ; API base https://footballcharts-backend.onrender.com/api/v1.
- API catalogue: 98 leagues in 44 countries; 31 UEFA associations in the European subset.
- Free no-key tier: 25 requests/day per IP, 20/min. Free key: 200/day after email confirmation, but MONEYBALL does not use a key.
- API updates once daily after overnight run, about 06:00 UTC; fixture endpoint returns upcoming fixtures for the next few days, with no date parameter.
- Free plan is for personal/private projects with attribution. If other people use the app/site/bot, Commercial plan is required. Raw API responses/data may not be redistributed. Terms: https://www.football-charts.com/terms
- No free-tier odds or per-match xG/shots/pass stats. Provider model predictions are deliberately discarded.

### Coverage gain
- Seven previously uncovered UEFA associations gain a tier-1/2 catalogue source: Azerbaijan, Bulgaria, Estonia, Hungary, Latvia, Lithuania and Serbia.
- Combined catalogue evidence rises from 30/55 to at least 37/55. The 18 remaining associations without a verified current tier-1/2 national domestic source: Albania, Andorra, Armenia, Belarus, Bosnia and Herzegovina, Faroe Islands, Georgia, Gibraltar, Iceland, Israel, Kosovo, Liechtenstein, Luxembourg, Malta, Moldova, Montenegro, North Macedonia and San Marino.
- Only eight league IDs are allowlisted: azer, bulgaria1, estonia, hungary1, hungary2, latvia, lithuania, serbia1. Women's, youth, third-tier, regional and exhibition competitions are excluded.
- All eight fixture endpoints returned valid JSON. The 17 Nov sample had no same-day fixture among these eight; upcoming fixtures were present for 20–23 Nov in Bulgaria/Azerbaijan/Hungary/Serbia, Hungary II on 21–22 Nov, next-known dates 21 Nov Lithuania and 22 Nov Estonia; Latvia had no fixture in the next three days. This is endpoint validation, not a completed database import.
- TheSportsDB check: all-leagues returned only 10 rows; 21 Nov events-day returned 3 events (two Brazil, one Sweden), adding no missing UEFA country.
- OpenFootball Europe index: 207 files, mostly 2024–25 or 2025 calendar seasons. Only France, Netherlands and Portugal show 2026–27 entries. CC0/public domain, useful for historical research but not a current feed for the remaining gap.
- FotMob and SofaScore were not adopted despite technically reachable endpoints. FotMob's terms prohibit automated retrieval without permission; SofaScore terms prohibit database extraction/re-use without express consent. References: https://github.com/probberechts/soccerdata/issues/918 and https://www.sofascore.com/terms-and-conditions (2.8–2.9). Do not repeat scraping probes or integrate without written permission.

### Implementation in MAIN
- Commit 2d1ae325a7d8ad4bbaf4d2697434c5e6a2b62acb adds the Football Charts fallback to authenticated footynomad-sync, provider aliases and regression tests. It calls only eight allowlisted league endpoints, filters to the exact Europe/Brussels date, parses documented UTC timestamps, stores minimal fixture fields and source URL/attribution, and discards the provider model and stats.
- Commit f382cab9cb8228ef64ad154a602966e9037edf42 adds an owner-only gate for personal-use licensing. The feed is fetched only for owner UUID 668d578c-40dd-4767-8b9d-6b17c7eeebb5; other signed-in accounts skip it. It is not exposed through public moneyball-public-sources.
- Cache: 12 hours after full success, 30 minutes after partial failure. Eight requests per scan; two scans could use up to 16 of 25 keyless daily requests if isolate cache is cold. Repeated manual scans can exhaust the limit; failures do not block FootyNomad.
- Migration 20261117102000_add_footballcharts_bulgaria_lithuania_aliases.sql applied. SQL now accepts Bulgaria efbet League and Lithuania TOPLYGA.
- SQL regression 15/15 passed. Frontend tests, Edge Function type-check and build passed.
- GitHub CI 44053372684 SUCCESS; Cloudflare MAIN deploy 44053372690 SUCCESS for f382cab9. Supabase footynomad-sync v88 deployed with verify_jwt=true; deployed source inspection confirms allowlist, owner gate, attribution and model exclusion.
- Worker root and /login load; /panel returns login_required without a user session. Authenticated post-deploy scan is still pending, so DB import is not yet proven end-to-end.

### Next actions
1. Verify footynomad-sync v88 on the next authenticated MAIN scan (15:00 Europe/Brussels): provider status, requests, eligible fixture count, inserts, deduplication and predictions. Do not fabricate a user session or request credentials.
2. Monitor the 25/IP daily keyless request budget; keep to eight allowlisted leagues. No key is stored or required.
3. Find lawful current feeds for the 18 remaining associations. Do not treat old OpenFootball files as current fixtures or scrape FotMob/SofaScore.
4. Fresh Belgian bookmaker odds remain unavailable; MAIN/MEGA/EXTRA stay blocked when verified odds are absent.
5. Issue #77 stays OPEN; project is not complete.
## FootyNomad day-page vs DB reconciliation — 2026-11-17 10:24 Europe/Brussels

- Full FootyNomad page for 17 Nov reports 173 matches across 20 countries: https://footynomad.com/fixtures/2026-11-17
- Owner DB contains 99 FootyNomad rows for the Brussels-local day. Grouped DB counts: 41 European domestic-category rows, 57 UEFA/World competition rows (senior Nations League and U17/U19/U21/U20 competitions), plus one Ukraine Persha Liga row involving Polissya II.
- The page's European domestic categories are exactly France National 2 (1), Czech 3. liga (1), England domestic lower tiers/cups (28), Northern Ireland Championship (2), Portugal U23 (1), Scotland Lowland League (8) = 41; all 41 are present in the DB. No European domestic day-page fixture omission was found in this comparison.
- Exactly 2/41 European domestic rows qualify: Northern Ireland Championship matches Rathfriland–Moyola Park and Warrenpoint–Glenavon. The remaining 39 are correctly out of scope: France National 2 (tier 4), Czech 3. liga (tier 3), England EFL Trophy/cups and National League North/South + Non-League Premier (lower tiers), Portugal Liga Revelação U23, Scotland Lowland League (below tier 2).
- Ukraine Persha Liga is not a reserve-tier alias issue: one side is Polissya II, so the B-team exclusion correctly rejects it.
- The 173 page total is global, not Europe-only: it includes AFC U17, AFCON qualifiers, friendlies and non-European domestic fixtures. Do not compare 173 directly with the 99 Europe-filtered stored rows or treat the difference as an importer failure.
- This reconciliation confirms the day-specific European filter and importer coverage for the visible European domestic categories. It does not prove every country has a source on every date; the separate 18-country source gap remains.
## OpenLigaDB / FixtureDownload checks and remaining provider deploy — 2026-11-17 10:27 Europe/Brussels

- OpenLigaDB directory returned 849 historical/current-season rows. Filtering 2025+ showed the current 2026 season is concentrated in Germany plus selected already-covered countries (Austria, England, Netherlands, Spain) and international tournaments. It adds no new association among the remaining 18. The Spanish LaLiga 2026 endpoint returned 380 records with valid matchDateTime; Eredivisie returned 306 but matchDateTime was null and matchDateTimeUTC was the invalid 1970-01-01 sentinel; Austria shortcuts tested returned zero. Do not import the broken ERE time values.
- FixtureDownload's current football catalogue exposes UEFA tournaments and some major domestic leagues, but no verified domestic tier-1/tier-2 feed for the remaining 18 associations. No new integration added.
- Important deployment follow-through: moneyball-free-feed was updated in code with efbet League and TOPLYGA aliases but was still deployed at v43. It is now deployed as v44, verify_jwt=true, preserving JWT protection. footynomad-sync remains v88, verify_jwt=true. This closes the code-vs-edge version mismatch for the new aliases.
- No authenticated user scan was run from this audit; the next 15:00 MAIN scan remains the end-to-end check.
## Correction: FootyNomad upcoming day pages expand verified coverage — 2026-11-17 10:35 Europe/Brussels

The previous 18-country gap was overstated because it relied too heavily on the FootyNomad /browse directory, which lists only 13 countries and is not a complete catalogue. Current day fixture pages expose more country/league sections.

### Day-page observations
- 20 Nov 2026: 342 fixtures / 72 countries. Additional senior domestic top-two labels included Bulgaria First/Second League, Cyprus 2. Division, Armenia Premier League, Azerbaijan Premyer Liqa/Birinci Dasta, Georgia Erovnuli Liga, Gibraltar Premier Division, Kosovo Superliga, Macedonia First League and Malta Premier League.
- 21 Nov 2026: 1,269 fixtures / 103 countries. Additional labels included Andorra 1a Divisió, Armenia First League/Premier League, Belarus Premier League/1. Division, Bosnia Premijer Liga and 1st League FBiH/RS, Georgia Erovnuli Liga 2, Gibraltar Premier Division, Kosovo Superliga, Macedonia First/Second League, Montenegro First/Second League and San Marino Campionato.
- 22 Nov 2026: 908 fixtures / 95 countries. New senior domestic top-two labels include Albania Superliga/1st Division and Luxembourg National Division; the page also confirms Andorra, Armenia, Azerbaijan, Bosnia, Gibraltar, Kosovo, Macedonia, Malta and San Marino.
- 23 Nov 2026: 113 fixtures / 42 countries; no new previously-unobserved UEFA domestic league source was identified in the page's section headings.
- This adds 13 previously unobserved UEFA associations to the prior 37/55 catalogue evidence: Andorra, Armenia, Belarus, Bosnia and Herzegovina, Georgia, Gibraltar, Kosovo, Malta, Montenegro, North Macedonia, San Marino, Albania and Luxembourg. Current observed source coverage is therefore at least 50/55, not 37/55.
- Five associations remain unverified in this sample: Faroe Islands, Iceland, Israel, Liechtenstein and Moldova. Liechtenstein has no independent national league; its clubs play in the Swiss league system. Faroe Islands and Iceland use calendar-year seasons and may be between seasons in November. Israel has no fixture section in the 20–23 Nov sample. Moldova appears as a country heading with a match count but no competition heading or fixture-card details; do not infer a competition.

### Filter and parser validation
- Production SQL regression across 43 labels from the 20–21 Nov FootyNomad day pages passed 43/43. Controls include Andorra, Armenia, Azerbaijan, Belarus, Bosnia, Bulgaria, Cyprus, Georgia, Gibraltar, Kosovo, Macedonia, Malta, Moldova named leagues, Montenegro, San Marino, Northern Ireland, Romania and Croatia; lower-tier controls (Bulgaria Third League, Georgia Liga 3, Poland II Liga, England National League/League One, France Ligue 3, Italy Serie C, Spain Primera RFEF, Portugal Liga 3, Belgium First Amateur, Scotland Highland League, Switzerland 1. Liga Promotion) all reject.
- Additional 22 Nov SQL regression passed 12/12 for Albania, Luxembourg, Faroe Islands, Iceland, Israel, named Moldova leagues and empty Moldova competition. Empty competition correctly rejects; do not infer a league from country alone.
- The importer parser previously found the nearest league-group before checking the country heading. If a country section had no league heading, this could inherit a league from the previous country. Commit 243de2f00c8c86875c6a7335996e3a9abd41ce12 reverses the order and requires the league group to be after the current country heading (gs > cs). A regression test confirms blank competition remains rejected.
- Supabase footynomad-sync v89 deployed with verify_jwt=true. GitHub CI 44055361844 SUCCESS. Cloudflare MAIN deploy run 44055361947 was initiated for commit 243de2f; verify final status. The parser correction is not yet proven by a live authenticated import; verify at the next 15:00 scan.

### Current coverage statement
- At least 50/55 UEFA associations have a verified current tier-1/tier-2 fixture source in the combined catalogue/day-page evidence. This is source/season evidence, not a guarantee that every country has fixtures every day.
- The remaining five are not all true gaps: Liechtenstein has no domestic league; Faroe Islands and Iceland are out of season in November; Israel and Moldova need further official source/fixture verification.
- The FootyNomad /browse page is not an authoritative complete league directory. Use actual dated /fixtures/YYYY-MM-DD pages for source discovery and compare their competition sections against importer output. Do not count every global match as an eligible European match.
- The 17 Nov reconciliation remains unchanged: 41 European domestic-category rows in the page/DB; only two Northern Ireland Championship fixtures meet tier-1/2 senior-men scope.
## Shared FootyNomad parser + UI scope regression — 2026-11-17

### Second parser path corrected
- Discovery: the 15-minute automatic `moneyball-free-feed` had a separate FootyNomad HTML parser from authenticated `footynomad-sync`. The earlier country-heading/league-group fix had only been applied to the authenticated importer, leaving the automatic feed vulnerable to inheriting the previous country's league group when the current country had no competition heading.
- Commit `269e85f78b0d7a608fd6d1a1c4c339d646c663a7` adds shared `supabase/functions/_shared/footynomad-section.ts` and uses it in BOTH Edge Functions. A league group is accepted only if it follows the current country heading; missing competition remains null and is rejected by scope filters.
- Added two regression tests in `src/lib/domain.test.ts`: missing league heading cannot inherit the previous country's league; a league group after the current country heading is accepted.
- Supabase `moneyball-free-feed` deployed v45 and `footynomad-sync` deployed v90, both `verify_jwt=true`. CI run `44056482857` SUCCESS; Cloudflare MAIN Worker deploy `44056483454` SUCCESS.
- Triggered the real automatic feed through the existing cron-authenticated endpoint (HTTP request id 3964). Response HTTP 200: date 2026-11-17, reported fixtures 2, inserted 0, updated 2. The production feed table contains exactly two fixtures: Warrenpoint Town–Glenavon FC and Rathfriland–Moyola Park, both Northern Ireland Championship, scheduled 19:45 UTC. This is a real production feed refresh, not a mock.

### Prediction and results views aligned with canonical scope
- Found `moneyball_predictions_page` and `moneyball_results_page` did not apply the same European senior-men tier-1/tier-2 predicate already used by dashboard summary, selected picks and the match screen. This could expose legacy out-of-scope predictions/results in those two views.
- Migration `20261117110000_filter_prediction_and_results_views_to_european_top_two.sql` applied. It joins predictions to their match and applies `moneyball_is_eligible_european_match` plus senior-men scope in the prediction base CTE; results page applies the same filter to its match window. No historical rows, coupons, settlements or bankroll transactions were deleted or modified.
- Production RPC regression under the owner's auth context: first prediction page had 0 ineligible rows; first results page had 0 ineligible rows.
- GitHub CI `44056784876` SUCCESS; Cloudflare MAIN Worker deploy `44056784923` SUCCESS for commit `6ec923fc`. The app's `/` and `/login` routes load; `/panel` correctly remains protected and reports `login_required` without an authenticated session.

### Production day scope and outstanding proof
- 17 Nov database snapshot: 99 FootyNomad-sourced match rows for the day; exactly 2 pass the canonical eligibility predicate. Those two are the Northern Ireland Championship fixtures listed above. The remaining 97 are out-of-scope competitions/tiers (cups, youth, reserves, lower divisions, international matches etc.) and are not valid candidates. Existing legacy rows are preserved; current match, prediction and results views now filter them.
- Existing authenticated `mecze` page has separate '1. Szukaj meczów' (`footynomad-sync`) and '2. Analizuj' (`moneyball-predict`) actions, both using `brusselsDayKey(new Date())`. The automatic public feed refreshes independently every 15 minutes.
- The 17 Nov 09:33 UTC automatic feed refresh verified v45 in production. `footynomad-sync` v90 has been deployed, but no post-v90 authenticated user-triggered sync was performed from this audit; the database import through that authenticated path still needs end-to-end verification.
- Issue #77 remains OPEN. Continue source-vs-import comparison on dated FootyNomad pages and run the authenticated MAIN search/analysis from the user's session. Do not declare the app/project complete yet.
## Settlement-history read model scope fix — 2026-11-17
- Follow-up audit found `moneyball_history_page` (the pending/done settlement queue) also lacked the canonical Europe/senior-men/tier-1-or-2 predicate, although statistics, dashboard and match screen were already scoped.
- Migration `20261117111000_filter_history_page_to_european_top_two.sql` applied. It filters the history candidates CTE to eligible European senior men's domestic tier-1/2 matches. It does not delete or change any underlying match, prediction, result, coupon, leg, settlement or bankroll record.
- Auth-context SQL regression after migration: `todo_count=0`, `done_count=80`, and 0 ineligible rows on the returned done page. Zero todo is the actual current queue state, not a failed query.
- Current read-model scope now consistent across predictions page, results page, settlement history, dashboard, statistics and match list. Saved coupon/finance history is intentionally preserved.
## European source discovery expanded to 53/55 — 2026-11-17

New detailed audit: `docs/EUROPEAN_SOURCE_AUDIT_2026-11-17.md`. Official current 2026/27 sources were verified for 16 previously uncovered associations: Albania, Andorra, Armenia, Bosnia and Herzegovina, Faroe Islands, Georgia, Gibraltar, Iceland, Israel, Kosovo, Luxembourg, Malta, Moldova, Montenegro, North Macedonia and San Marino. Combined source evidence rises from at least 37/55 to 53/55 UEFA associations. Belarus remains the only country with a domestic league for which no current public fixture source was verified; Liechtenstein has no national league and its clubs play in the Swiss pyramid.

Canonical frontend, both Edge Function filters and SQL predicate aliases were updated for current official names: Abissnet Superiore; Lliga Multisegur Assegurances/Lliga Grup Pirineu; WWIN Liga Bosne i Hercegovine; Meistaradeildin/1. deild menn; Erovnuli Liga 2; Gibraltar Football League; Lengjudeild karla; Ligat Winner; Albi Mall Superliga; BGL Ligue/Promotion d'Honneur; VBet Malta Premier League; Liga 7777; Meridianbet 1. CFL; Prva/Vtora MFL. Existing aliases already covered Armenian Premier League and Campionato Sammarinese. SQL alias migrations applied through `20261117117000`; Edge Functions now deployed as moneyball-free-feed v50 and footynomad-sync v97.

Important: 53/55 is verified source-discovery coverage, NOT automated importer coverage. Official sources are not integrated as feed adapters until legal terms and stable no-key data access are checked. Production FootyNomad feed regression still returns exactly two eligible 17 Nov matches with HTTP 200.
## Correction: Belarus source found; coverage 54/55 — 2026-11-17
- Follow-up inspection of FootyNomad's 21 Nov 2026 page found Belarus `Premier League` (8 matches) and `1. Division` (9 raw matches). Production `footynomad-sync` v97 GET returned 8 top-tier fixtures plus 6 senior second-tier fixtures after excluding 3 reserve-team fixtures.
- Production parser GET for 21 Nov returned 301 fixtures across 43 countries; all 301/301 passed the canonical SQL `moneyball_is_eligible_european_match` predicate. Belarus's 14 returned fixtures also all pass.
- Combined source-discovery evidence is therefore 54/55 UEFA associations, not 53/55. Liechtenstein is the sole association without a national league; its clubs play in the Swiss pyramid, and the national cup is out of scope.
- This validates the dated source response and eligibility parser only; the authenticated POST/import into the owner's database remains unverified after the latest `footynomad-sync` deployment.

## 2026-11-17 — geographic Europe frontend scope deployed

- Adopted the UN Statistics Division M49 regional classification for the meaning of geographic Europe. Albania is included (Southern Europe); Israel, Armenia, Azerbaijan, Cyprus, Georgia and Türkiye are excluded (Western Asia); Kazakhstan is excluded (Central Asia). UEFA membership is not used as a substitute for geography.
- Canonical frontend helper in `src/lib/domain.ts` is used by Matches, Statistics and coupon candidate selection. Follow-up guards were added to MAIN dashboard selected picks, Predictions, Results, History/settlement and saved coupon data. The match page and coupon candidate query filter today's fixtures before loading associated predictions.
- Regression tests initially exposed stale positive assumptions from the old UEFA-based catalogue (110-row accepted fixture set, Georgia/Israel/Türkiye assertions, and explicit OpenMatchday ISR slug). These were corrected without disabling tests. Final CI #1226 passed tests, Deno type-check, TypeScript and build.
- Cloudflare MAIN deploy #812 succeeded for commit `8a3f98665a416a28ba277304680931dec394e103`; Worker version `44c4f0cd-ca34-4c30-b61a-53d621f72125`. Live root and /login fetch succeeded; protected /panel returned `login_required` without an authenticated session.
- No historical match, prediction, coupon, settlement or bankroll data was deleted or rewritten.
- **Critical boundary:** this was a Cloudflare frontend/client-side data-scope deployment. Supabase automatic importers, SQL eligibility functions and aggregate RPCs were not deployed with the M49 change. Backend ingestion/aggregate isolation is not yet proven. The app filters visible rows, but non-European records may still be stored or included in some backend aggregates until the backend runtime is separately updated and verified. Keep issue #77 OPEN; do not claim full project completion.


## Backend geographic-Europe remediation — 2026-11-17

- Root cause confirmed after the frontend M49 deployment: five Supabase Edge Functions still contained a legacy UEFA-style country allowlist. The stale logic explicitly accepted Israel, Armenia, Azerbaijan, Cyprus, Georgia, Kazakhstan and Türkiye and could also infer Europe from UEFA competition labels.
- Added shared source helper `supabase/functions/_shared/geographic-europe.ts`, based on UN Statistics Division M49 country/area geography, with explicit football-provider aliases for UK constituent associations and Kosovo. The helper does not treat `Europe` or `UEFA` as a country.
- Updated the country gate in `footynomad-sync`, `moneyball-free-feed`, `moneyball-results-sync`, `moneyball-public-sources` (including OpenMatchday league-index selection), `moneyball-predict`, and `moneyball-movi-odds-sync` to use the shared helper. Competition/tier and senior-men exclusions remain separate gates.
- Added Deno regression tests for positive European examples, Albania, country-code aliases, and rejection of Israel/Armenia/Azerbaijan/Cyprus/Georgia/Kazakhstan/Türkiye plus generic Europe/UEFA labels. Added the test command to both CI and Cloudflare deploy workflows.
- Added migration source `20261117130000_enforce_geographic_europe_m49_scope.sql` to wrap the canonical SQL tier predicate with the same geographic country check, preserving the existing tier matcher and historical data. Migration is source-only at this point.
- **Deployment boundary:** GitHub Actions deploys the Cloudflare Worker only. It does not deploy Supabase Edge Functions or SQL migrations. No Supabase runtime deployment was performed. Therefore backend ingestion/database enforcement is not yet verified in production; do not claim end-to-end geographic isolation until the migration and five Edge Functions are deployed through an authorized Supabase deployment path and tested against live data.
- Code commits: `b7d32c841195a9d6fddd756fac1ba22186f4420e` (shared helper + five functions), `1d0479af049cc27f0184c8044e7ae3f7964e2f47` (alias correction), `7edd8668d6f4a1f269c64b21d302708a62e499b0` (test correction), `63a5edaa6cf99a2894aa90e67ff1f04e8c153e0d` (CI test wiring), `746dbf17ec5c7a58eb4519d79370082ad82ea309` (MoviOdds country gate), `effa5063e006a40f30da26f3981987e9153865c5` (SQL legacy predicate privilege hardening). CI #1231 and #1232 both completed SUCCESS; Cloudflare deploy #818 completed SUCCESS for `effa5063e006a40f30da26f3981987e9153865c5`. This deployment updates only the Cloudflare Worker and does not deploy Supabase Edge Functions or SQL migrations. Cancelled intermediate deploy attempts are not counted as successful deployments.


## Manual fixture search HTTP 400 root-cause — 2026-11-17

- User screenshot showed Supabase Edge Function non-2xx during the manual match search.
- Read-only production logs confirmed `POST /functions/v1/footynomad-sync` returned HTTP 400 twice at 2026-11-17 10:31:33Z and 10:31:37Z (Belgium 11:31). The adjacent `moneyball-public-sources` call returned HTTP 200. Results-sync logs independently reported 173 FootyNomad fixtures for 2026-11-17. Thus the public fixture sources were reachable; the failure occurred in the authenticated import path.
- Production function version 97 and the main-branch source contained `req.headers.get("Authorization")?.replace(/^Bearer\\\\s+/i, "")` (two literal backslashes in the regex). It does not strip the normal `Bearer ` prefix. The function then forwards `Authorization: Bearer ` plus that unstripped value to PostgREST. This explains a downstream authorization failure surfaced as HTTP 400 by the function's outer catch. The exact DB error body is not retained in the function logs, so treat this as the strongly evidenced root cause, not a claim that the downstream 401 body was directly captured.
- Fixed source by adding shared `extractBearerToken` helper and tests (standard, case-insensitive, raw token, missing header), and wired tests into CI. Updated the match-screen error handler to read the Edge Function response body and show HTTP status plus the actual error, rather than the generic SDK non-2xx message.
- Commit: `5ff5fc72050dc3265d5203c6226d86061ffa960a`. CI #1233 and Cloudflare deploy #819 were running when this note was prepared.
- **Production activation remains pending:** the failing request is handled by Supabase Edge Function `footynomad-sync` (project `gzgeklcukrclgwbsmbsp`, active version 97). A Cloudflare Worker deploy cannot replace this function. Under the project's established Cloudflare/GitHub-only deployment constraint, do not deploy directly to Supabase. The source fix must be activated through the authorized Supabase deployment path before a live retry can confirm recovery.


**Validation update:** CI #1233 SUCCESS and Cloudflare deploy #819 SUCCESS for `5ff5fc72050dc3265d5203c6226d86061ffa960a`. The bearer-token helper tests, geographic scope tests, Edge Function type-check, app tests, TypeScript and build passed. Cloudflare deployment updates the client error detail display; it does not activate the corrected `footynomad-sync` on Supabase. Production Edge Function version was confirmed as 97 during diagnosis; live recovery is not yet verified.


## Supabase production activation — footynomad-sync v99 — 2026-11-17

- User explicitly authorized a one-time production deployment of the corrected `footynomad-sync` to Supabase project `gzgeklcukrclgwbsmbsp`.
- Before deployment, verified the live function was version 97, ACTIVE, with `verify_jwt=true`. Its active source still had the malformed Bearer regex and only the old `footynomad-section` dependency. Read-only logs showed two POST 400 responses on 2026-11-17 10:31:33Z and 10:31:37Z, both against deployment v97; public-source requests returned 200. Prior log query did not retain the inner function exception body, so the bad token normalization is the strongest source-level cause, not a directly observed PostgREST error body.
- A first deployment attempt failed bundle resolution due to relative helper path layout; no successful runtime activation was assumed from that attempt. A second deploy attempt produced v98 with a duplicated entrypoint path, which was immediately superseded. The final successful deployment is v99, using a self-contained one-file bundle generated from the committed MAIN source plus its exact shared helper contents. This avoids runtime relative-import resolution failures.
- Verified live metadata after deployment: function `footynomad-sync` status ACTIVE, version 99, `verify_jwt=true`, entrypoint `source/index.ts`, single deployed file `index.ts`. The bundle includes the corrected Bearer extraction and M49 country filter. No auth setting was weakened and no database rows were deleted/rewritten.
- Cloudflare MAIN remains deployed at commit `5ff5fc72050dc3265d5203c6226d86061ffa960a`; CI #1233 and Cloudflare deploy #819 succeeded. Documentation was updated on MAIN after the live activation.
- **Still required for end-to-end proof:** a real authenticated POST scan from the app after v99 and inspection of its function logs plus `scan_runs`/matches results. The most recent database scan rows inspected pre-deployment were not a post-v99 test. Do not claim the user's button is fully verified until a post-deploy scan returns 2xx and stores the expected eligible European fixtures.


## All-tier European domestic fixture scope — 2026-11-17

- Latest user request expands match discovery from first/second tier only to ALL senior men's domestic league tiers in geographic Europe (UN M49).
- Still exclude cups/knockouts, international and national-team competitions, youth/U teams, women's competitions, reserve/B/II/III teams, and all non-European countries.
- Root cause of the low count: the previous tier allowlist explicitly rejected lower divisions. The 11:45 Brussels manual request was healthy after footynomad-sync v99 (HTTP 200, completed scan, two stored matches); the count reflected the old scope, not a truncated response.
- Independent FootyNomad review identified previously rejected senior domestic fixtures in France National 2, Czech 3. liga, England National League North/South and Non-League Premier, and Scotland Lowland League. Ukraine Persha Liga fixture UCSA–Polissya II remains excluded as a reserve side.
- Source changes on MAIN: shared domestic-league-scope helper and Deno tests; all-tier filters in footynomad-sync, moneyball-free-feed, moneyball-predict and OpenMatchday catalogue discovery; frontend eligibility and match-screen text updated; SQL migration 20261117150000_expand_european_leagues_to_all_senior_tiers.sql.
- Geographic M49 country boundary is unchanged: Albania included; Israel, Armenia, Azerbaijan, Cyprus, Georgia, Kazakhstan and Türkiye excluded.
- End-to-end verification is still required: CI and Cloudflare MAIN deploy, SQL migration, four Edge Function deployments, then authenticated manual scan checking lower-tier inclusion and cup/international/youth/women/reserve/non-European exclusions. Do not call the task complete until those checks pass.


### All-tier implementation CI follow-up — 2026-11-17
- First CI attempt caught a source-edit regression in footynomad-sync: a scripted removal also removed importer constants/configuration. This was not deployed; Cloudflare deployment was blocked by CI as intended.
- Restored footynomad-sync from the pre-change MAIN source and applied the scope changes without deleting configuration. SUPABASE_URL, KEY, CORS and runtime imports are present again.
- Tightened cup exclusion aliases to include Supercopa/Supercoppa/Supercup. Removed unnecessary SECURITY DEFINER from the shared eligibility predicate; existing legacy wrapper permissions remain unchanged.
- Re-run full CI and Cloudflare MAIN deployment before any Edge Function or database activation.


### Follow-up audit — live runtime mismatch and all-tier regression hardening (2026-11-17, 12:xx Europe/Brussels)

- Re-read MAIN at HEAD `08fca6c9e4aa8d53c7bc4e2de05b158d3f6692f8`. The all-tier code and migration were already committed; this follow-up does not recreate them.
- Confirmed GitHub CI run `44070206292` SUCCESS and Cloudflare MAIN deploy `44070206451` SUCCESS for that HEAD. Cloudflare deployment is frontend-only; it does not deploy Supabase Edge Functions or SQL migrations.
- Read-only production metadata: `footynomad-sync` ACTIVE v99, `moneyball-free-feed` v50, `moneyball-predict` v246, `moneyball-public-sources` v63. Production migration history ends at `20261117094948`; migration `20261117150000_expand_european_leagues_to_all_senior_tiers` is not applied.
- Read-only production SQL test of the currently active shared predicate returned: France National 2=false, Czech 3. liga=false, England National League North=false, Scotland Lowland League=false, Northern Ireland Championship=true. This proves the production database still enforces the previous first/second-tier scope.
- Public FootyNomad pages for 2026-11-17 independently list lower-tier European domestic fixtures, including France National 2, Czech 3. liga, England National League North/South and Non-League Premier, and Scotland Lowland League. The same pages also include cups, U21/U23/youth, reserve sides and non-European fixtures, which must remain excluded.
- Confirmed current MAIN source already contains all-tier eligibility in `domestic-league-scope.ts`, `moneyball-free-feed`, `moneyball-predict`, `moneyball-public-sources`, frontend `isEuropeanDomesticLeague`, and migration `20261117150000`. The direct FootyNomad importer also uses the shared all-tier predicate; removed its unused legacy top-two helper and renamed the stale OpenMatchday helper for clarity.
- Added end-to-end frontend eligibility regressions for National 2, Czech 3. liga, English National League North and Scottish Lowland League; retained explicit cup rejection. Updated the frontend eligibility comment to describe all senior tiers.
- **Deployment blocker:** under the user's existing GitHub/Cloudflare-only restriction, do not directly deploy Supabase Edge Functions or apply the SQL migration. No Supabase deployment workflow exists in `.github/workflows`; current workflow only builds/deploys Cloudflare. Therefore this commit can validate/deploy Cloudflare, but cannot activate the backend changes. Do not report all-tier discovery as live until the authorized backend activation path is provided.
- No historical matches, predictions, coupons, results or bankroll transactions were deleted or rewritten. Issue #77 remains open.


### Final CI/Cloudflare verification for all-tier frontend commit (2026-11-17)

- Commit `9181ba3c50f0f5d66f1a825bc6b35808c37cfffe` initially failed Deno type-check because the attempted cleanup removed more than the obsolete tier helper from `footynomad-sync`, including runtime declarations (`SUPABASE_URL`, `KEY`, `cors`, `runLimited`, `isEuropeanFixture`). CI blocked deployment as intended; this failed commit was never deployed.
- Corrected by restoring the exact importer from parent MAIN `08fca6c9e4aa8d53c7bc4e2de05b158d3f6692f8` and making only the safe helper-name replacement. No importer configuration or runtime declarations were removed.
- Corrective commit: `9eba11e7d325e392322b4c8b496b6c4e7cb473b6`.
- GitHub CI run #44071134664: SUCCESS — Deno geographic scope tests, all-tier tests, bearer tests, Deno Edge Function type-check, application tests, TypeScript check and build all passed.
- Cloudflare MAIN deploy run #44071134655: SUCCESS — Cloudflare build and Worker deployment passed.
- MAIN now points to `9eba11e7d325e392322b4c8b496b6c4e7cb473b6`. The frontend and client eligibility are deployed. The production Supabase state is unchanged: `footynomad-sync v99`, `moneyball-free-feed v50`, `moneyball-predict v246`, `moneyball-public-sources v63`; SQL migration history still does not contain `20261117150000_expand_european_leagues_to_all_senior_tiers`.
- Consequently, lower-tier eligibility remains false in the live database predicate until the backend migration and matching Edge Function versions are activated through an authorized backend deployment path. Do not repeat a manual scan yet and expect all tiers.
- External fixture evidence: FootyNomad 17 Nov 2026 (`https://footynomad.com/fixtures/2026-11-17`, `https://footynomad.com/list?date=2026-11-17`), OpenMatchday league index (`https://github.com/oladeeayo/open-matchday/blob/master/LEAGUE_INDEX.md`), Non-League Ranking (`https://www.nonleagueranking.com/fixtures.php?Date=2026-11-17&game=all`). These sources support the lower-tier examples; they do not prove exhaustive Europe-wide daily coverage.
- Issue #77 remains OPEN. No historical data, coupon, settlement or bankroll row was deleted or rewritten.


## Backend activation and all-tier production verification — 2026-11-17

### Authorization and deployed backend
- User explicitly authorized production deployment of the all-tier SQL migration and matching Supabase Edge Functions.
- Supabase project: `gzgeklcukrclgwbsmbsp`. No Vercel or TEST environment was used.
- Applied SQL migration `expand_european_leagues_to_all_senior_tiers`, recorded by Supabase as version `20261117112345`.
- Applied regression-only SQL migration `validate_real_fixture_reserve_exclusions`, recorded as `20261117113722`.
- Active Edge Functions after deployment, with existing JWT settings preserved:
  - `footynomad-sync` v100, `verify_jwt=true`
  - `moneyball-free-feed` v52, `verify_jwt=true`
  - `moneyball-predict` v247, `verify_jwt=false`
  - `moneyball-public-sources` v64, `verify_jwt=false`
- All functions deployed as self-contained one-file bundles containing the exact committed shared helper sources. This avoids the earlier relative shared-import bundle-resolution problem. No secrets or auth settings were changed.

### Source audit for 2026-11-17
- FootyNomad day page reported 172 fixtures across 20 countries. Its domestic European senior league headings included:
  - France National 2 — 1 fixture
  - Czech 3. liga - CFL B — 1 fixture
  - England — 21 senior league fixtures across National League North/South and four Non League Premier regional divisions; additionally EFL Trophy (1), Premier League Cup (1), Professional Development League (4), all excluded
  - Northern Ireland Championship — 2 fixtures
  - Scotland Lowland League — 8 fixtures, including Newton Stewart v Celtic II, which is excluded as a reserve side
- The Czech 3. liga fixture was Pardubice II v Horní Ředice; it is correctly excluded because Pardubice II is a reserve team. Thus the FootyNomad accepted count is 31, not 33.
- The accepted 31 comprise England 21, France 1, Northern Ireland 2, Scotland 7.
- Other FootyNomad competitions on the date included international/national-team competitions, U17/U19/U21, non-European domestic leagues, cups and U23. These remain excluded.
- Independent checks: BetExplorer, SportPremi, SKORGOL/Koraview for Pardubice II v Horní Ředice; official Scottish Lowland Football League match centre and Flashscore/SoccerPunter for Lowland fixtures.

### Production feed and database proof
- Scheduled `moneyball-free-feed` run at 2026-11-17 11:31:01 UTC completed successfully and stored 31 FootyNomad fixtures for the Brussels date; 0 missing kickoff timestamps.
- Feed grouping: England National League North 5, National League South 2, Non League Premier Isthmian 4, Northern 4, Southern Central 3, Southern South 3; France National 2 1; Northern Ireland Championship 2; Scotland Lowland League 7.
- Public-source endpoint returned 22 raw fixtures from four sources and 11 eligible geographic-European senior domestic fixtures after filtering; the 11 were OpenMatchday rows. ESPN Nations League and other non-domestic/non-European rows were rejected.
- Production scheduled importer log at 11:35:08 UTC: `feed_rows=31`, `public_rows=11`, `eligible_rows=31`, `inserted=0`, `skipped_existing=31`, `deduplicated_candidates=0`, no feed or public-source error. This confirms the feed rows already existed in the main matches table and were recognized as eligible.
- Main match registry for 2026-11-17: 110 rows for the owner, 43 eligible rows before duplicate collapse, 67 rejected, 11 date-only rows. The prediction page's canonical deduplication yields 40 unique eligible senior men's fixtures (3 duplicate source rows collapsed).
- Live SQL eligibility tests passed: France National 2, England National League North, Scotland Lowland League, Northern Ireland Championship accepted; Albania accepted; Israel/Türkiye/Cyprus and World/Nations League, EFL Trophy, U23 and reserve sides rejected.
- Regression discovered and fixed in validation: synthetic team name `Club B` looked like a B-team suffix and was correctly rejected; senior-league validation fixtures now use neutral team names. Actual reserve checks for Pardubice II and Celtic II pass as excluded.

### Production prediction scan
- The prior scan state had been marked completed after only 2 fixtures and a 6-hour cooldown. After confirming no active lease, the current-day scan's `next_scan_at` was advanced to now (no match/history/coupon/bankroll rows were changed) so the existing minute scheduler could reprocess the full day.
- Scheduled `moneyball-predict` production scan completed successfully: 4 batches, 40 fixtures processed, status `completed`, no error, lease released. Next scheduled run is 2026-11-17 14:00 UTC = 15:00 Europe/Brussels.
- For all 40 canonical eligible fixtures, database verification found: 40/40 have a 1X2 prediction, 40/40 have all three separate Double Chance selections, and 40/40 have at least one Goals prediction.
- The model's weak predictions remain recorded as `ODRZUCONY`; they are not silently omitted. No coupon or bankroll data was altered by this task.

### Cloudflare MAIN and UI smoke test
- Latest code commit before this documentation update: `5ab413e6f05c6ae9c63307bb4bc6e3797413e000`.
- GitHub CI #44075655027 SUCCESS; Cloudflare MAIN deploy #44075655122 SUCCESS.
- Production Worker root and `/login` return the expected app pages. Unauthenticated `/panel` and `/mecze` correctly return `login_required`.
- Frontend geographic/all-tier filtering is deployed and covered by CI. A signed-in visual browser session was not available during this run, so the final authenticated screen-level check remains open; do not claim that visual session was performed.
- Supabase advisors show existing unrelated warnings (service-only RLS tables without user policies, pg_net in public, selected SECURITY DEFINER RPCs, leaked-password protection disabled). No unrelated security policy, auth setting, or extension was changed in this repair.

### Remaining completion check
- Verify next scheduled `moneyball-free-feed` refresh uses v52's updated all-tier audit note.
- Perform an authenticated click-through of the app's Matches and Predictions screens after the user signs in, confirming the 40 canonical fixtures are visible and non-European/cup/youth/women/reserve rows are hidden.
- Keep issue #77 open until that authenticated UI check is completed. Overall MONEYBALL GLOBAL is not declared finished by this fixture-scope repair alone.


### Country-alias parity and final feed refresh — 2026-11-17

- Added Bosnia & Herzegovina / Bosnia-Herzegovina aliases to shared TypeScript and frontend geographic-Europe country sets. SQL country matching now applies Unicode NFD normalization before matching aliases; Åland Islands is handled consistently. Israel and Türkiye remain excluded.
- Applied SQL migration `normalize_geographic_europe_country_aliases`, Supabase version `20261117114432`. Live SQL proof: Bosnia & Herzegovina=true, Bosnia-Herzegovina=true, Åland Islands=true, Bosnia domestic league=true, Israel=false, Türkiye=false.
- Redeployed backend functions from current MAIN sources. Active versions: `footynomad-sync v101` (JWT true), `moneyball-free-feed v53` (JWT true), `moneyball-predict v248` (JWT false), `moneyball-public-sources v65` (JWT false). Existing JWT settings preserved.
- Scheduled feed refresh 2026-11-17 11:46:02 UTC succeeded with 31/31 eligible FootyNomad fixtures and the updated note confirming all senior domestic league tiers. No stale/non-matching cache rows were removed.
- Post-deploy public-sources smoke test: ok=true, 22 raw fixtures, 11 eligible European senior domestic fixtures; all returned rows pass country/gender scope.
- Latest code commit `07b2111e0aadd8c4d86edb3b3c23c56febd37c5d`; CI #44076707101 SUCCESS; Cloudflare MAIN deploy #44076707261 SUCCESS.
- Older issue #76 (tier 1/2 only) is closed as superseded by broader all-tier issue #77. Issue #77 remains open only for authenticated UI screen verification.


## Prediction screen coupon-reference query optimization — 2026-11-17 11:58 UTC

- A fresh source audit found `PredictionsView` still loaded the complete `coupon_legs` table solely to protect edit/delete actions for visible predictions. This defeated part of the server-side prediction pagination and could grow with coupon history.
- Added `fetchCouponLegsByPredictionIds()` in `src/lib/db.ts`: owner-scoped, deduplicated, chunked requests limited to the prediction IDs displayed in the currently loaded prediction pages. Empty ID lists return without a database request.
- Added `predictionCouponLegsQuery()` in `src/lib/queries.ts`, keyed by sorted visible prediction IDs. Updated `PredictionsView` to use this query rather than `tableQuery("coupon_legs")`; edit/delete remains blocked until relevant coupon references are loaded and still prevents deleting any prediction used by a coupon.
- Added query invalidation for `prediction-coupon-legs` to both success and error paths in `useAction`, so coupon creation/cancellation and partial multi-step failures cannot leave the safety guard stale.
- Source re-read from `main` confirms the old full-table `tableQuery("coupon_legs")` call is absent from `PredictionsView`, helper/query wiring exists, and both mutation invalidation paths include the scoped key.
- Code commits: `1b14f0e3ada4efd348fdce67b4e917804ac20e95`, `34e68c535a572d4af03f4b8eb8f2e3d71f6d4151`, `724f79a390f9ec0845eb02b7af65105c1e0552d6`, `86855aacb4dc350f8285b02ce04ea979635a43b2`.
- Validation status: source-level checks only. No CI/Vitest/TypeScript/build result has yet been retrieved for these commits; the combined GitHub commit-status endpoint currently exposes only the unrelated Vercel build-rate-limit failure, which is not the production host. No Cloudflare deployment is claimed. Run the repository CI and Cloudflare MAIN deployment, then verify the exact deployed SHA and authenticated prediction screen.
- Browser automation for authenticated production UI is currently blocked: the available browser profile has no recorded sign-in for the Worker domain and the browser automation wallet returned a zero balance. Do not attempt to bypass login or change user data; obtain a user-provided authenticated screenshot or explicit sign-in setup before that visual acceptance test.
- Preserve all prediction/coupon/history/settlement/bankroll records. This change only narrows reads and invalidates cached references.

- Dodatkowa osłona UX w commicie `bfaf7750e90abec465e774fe26f5a7332ff63267`: gdy pobranie powiązań kuponowych zakończy się błędem, ekran Prognozy pokazuje wyraźny komunikat i przycisk ponowienia; edycja/usuwanie nadal pozostają zablokowane do czasu potwierdzenia braku/presencji powiązania. To zapobiega cichej blokadzie i nie osłabia ochrony historii.


## Deployment ledger — 2026-11-17 14:15 UTC
- Production source: `main` HEAD `7a461971b32d5fe2623707904f39c9455031352b` — `fix: update production league scope fingerprint`.
- GitHub Actions Moneyball CI run `44100626166`: SUCCESS.
- Cloudflare Workers production deployment run `44100625996`: SUCCESS.
- Live public Worker smoke check: HTTP page content fetched successfully; title `MONEYBALL GLOBAL 2.0`; meta `league-scope-version=europe-all-senior-domestic-tiers-2026-11-17`; measured fetch latency about 388 ms.
- This confirms the frontend fingerprint is live on the production Worker. It does NOT independently prove that an authenticated scan has ingested all eligible fixtures or that the user-authenticated Tracker UI/backup round-trip has passed.
- Previous docs-only commit `c3922e0a9000a513d590ec6f3e984e93c0c6825f`: CI run `44098323507` SUCCESS; Cloudflare run `44098323620` SUCCESS.
- Continue from this exact HEAD and these verified results. Do not rerun completed deployment checks unless a new commit, regression, or production discrepancy requires it.


## Daily Europe scope and prediction audit — 2026-11-17
- Read-only production DB audit for the Brussels-local date 2026-11-17 using `moneyball_is_eligible_european_match`.
- 32 distinct eligible senior men's European domestic matches are stored; 31 scheduled and 1 postponed. No live or finished match in this scoped set at audit time.
- Coverage by eligible competition includes English National League North/South and Non-League Premier regional divisions, French National 2, Northern Ireland Championship and Scottish Lowland League. These lower-tier competitions are now admitted by the all-tier scope.
- Prediction rows are not the same as match count: there are 421 prediction rows across 32 distinct matches because multiple markets/selection records exist.
- 1X2 audit: 32 rows for 32 matches with a probability-bearing current record; 30 rejected because the selected probability did not exceed the >75% coupon threshold, one rejected for no confirmed current market odds, and one inactive/postponed status. Older superseded NULL-probability rows remain in history and are not counted as current model forecasts.
- Double Chance has 93 probability-bearing rows across 31 matches, all currently rejected; Goals has 256 probability-bearing rows across 32 matches, currently rejected under the >75% candidate threshold. Do not misrepresent these as strong picks or create coupons from them.
- This is a successful scope-ingestion/recording check, not proof that every European country has a source on every date. Continue coverage-gap checks and inspect the authenticated UI/scan run metrics separately.
- No production data was modified during this audit.


## Runtime health snapshot — 2026-11-17 14:25 UTC
- Current production Supabase Edge Function versions confirmed ACTIVE: `footynomad-sync v101`, `moneyball-free-feed v53`, `moneyball-predict v249`, `moneyball-results-sync v72`.
- Last-24h function edge logs for these exact current versions: FootyNomad 4/4 HTTP 200 (avg 3.745 s, max 7.221 s); free feed 11/11 HTTP 200 (avg 2.201 s, max 2.955 s); predictor 130/130 HTTP 200 (avg 2.740 s, max 30.776 s); results sync 87/87 HTTP 200 (avg 5.088 s, max 8.427 s).
- Historical errors in the same 24-hour log window belong to older deployed versions (predictor v217/v218 and FootyNomad v97); no HTTP errors were observed for the currently active versions in this grouped check. Older FootyNomad v97 also returned HTTP 400 and is not the active version.
- The predictor v249 max latency of 30.776 s is a performance watch item despite all requests returning HTTP 200; inspect long-running batches before changing concurrency or schedules.
- A previous 1X2 forecast record was superseded and retained with NULL probability; it is historical and must not be counted as the current model output.
- Production data was only read. No migrations, data writes, cron changes, or Edge Function redeploys were made in this runtime audit.


## Predictor cold-start latency repair — 2026-11-17 14:47 UTC

- Confirmed current main HEAD before the change: `0f93ef0855e80d15119ec6ec3d8d48506fb375b3`; current production `moneyball-predict` was ACTIVE v249 with `verify_jwt=false`.
- Source inspection identified three independent public historical xG archives (OpenPlay, StatsBomb Open Data, American Soccer Analysis) being fetched sequentially, each with an 18-second timeout. This made cold-start latency pay the sum of network waits even though the datasets are independent.
- Changed `supabase/functions/moneyball-predict/index.ts` to fetch the three archives concurrently with `Promise.allSettled`, retaining each dataset's schema/team-count validation and independent fallback behavior. A failed archive is logged and omitted; successful archives continue to be merged exactly as before. No model equations, thresholds, source priority, prediction rows, coupons, bankroll, or historical data were changed.
- Source commit on MAIN: `7a0d58f737946bc11eb4826692fd6a77d5a26eb0` — `perf: fetch historical xG archives concurrently`.
- Deployed the exact committed function source to production Supabase project `gzgeklcukrclgwbsmbsp` as `moneyball-predict v250`. Deployment returned ACTIVE; follow-up `get_edge_function` and `list_edge_functions` confirmed v250 ACTIVE, `verify_jwt=false` unchanged, and the deployed bundle contains `loadXgDataset` and `Promise.allSettled` with no old sequential loader.
- Shared helper sources were bundled into the one-file deployment from current MAIN: `geographic-europe.ts` blob `af468e2cbc7b909c034827b9651eb4684bdd46da`; `domestic-league-scope.ts` blob `6fea2f6eb9aa1e138f4cd554e15efe48aa2cb27b`.
- Validation boundary: successful Supabase deployment and deployed-source inspection are confirmed. A live authenticated/scheduled POST scan and before/after latency comparison have NOT yet been run; do not claim measured performance improvement yet. GitHub combined status exposed only the unrelated Vercel build-rate-limit failure; this project does not use Vercel. No Cloudflare deployment is claimed for this backend-only code step.
- No database migration or data mutation was performed. Next: inspect v250 execution logs after the next scheduled scan, compare p50/p95/max latency to v249, and verify all three xG sources remain independently represented where available.


## Continuation audit — 2026-11-17 17:04 Europe/Brussels

- Resumed from MAIN without repeating prior fixes. Repository remains `damianwalus3-jpg/moneyball-global`, branch `main`; production remains Cloudflare Worker `https://moneyball-global.damianwalus3.workers.dev/`. No Vercel, TEST, or Lovable used.
- Re-read issue #77 and the European source audit. Scope remains all geographic-European senior men's domestic league tiers for the current Europe/Brussels day; exclude cups, international competitions, women, youth, academies and reserve/B teams. Source discovery is 54/55 UEFA associations; Liechtenstein has no national domestic league and its clubs compete in Switzerland. This is source discovery, not 54-country automated importer coverage.
- Live active Supabase functions verified: `footynomad-sync v101` (JWT true), `moneyball-free-feed v53` (JWT true), `moneyball-predict v250` (JWT false), `moneyball-public-sources v65` (JWT false), `moneyball-results-sync v72` (JWT false). No JWT settings changed.
- Predictor v250 post-deploy logs (2026-11-17 14:25–16:05 UTC): 79/79 HTTP 200; average 1.862 s, p50 1.635 s, p95 3.587 s, max 6.649 s. v249 in the adjacent earlier interval: 21/21 HTTP 200; average 1.781 s, p50 1.741 s, p95 2.609 s, max 3.807 s. This does not yet prove a performance improvement; keep monitoring and do not claim the old 30.776 s tail has been eliminated.
- Production 17 Nov fixture reconciliation using the current SQL eligibility predicate and Brussels-local date: 43 eligible source rows collapse to 40 canonical fixtures (3 duplicate source rows). All 40 canonical fixtures have 1X2 and Goals probabilities. 39/40 have Double Chance probabilities; the exception is the postponed Torquay–Dover match. Eleven date-only OpenMatchday rows include two duplicate fixtures (Oxford City–Macclesfield and Spalding United–Hebburn Town) whose canonical FootyNomad records already have confirmed 19:45 UTC kickoffs. Do not create extra predictions or mutate the duplicate rows.
- Verified official fixture pages for those two duplicate examples: Oxford City–Macclesfield 17 Nov 19:45 UTC; Spalding United–Hebburn Town 17 Nov 19:45 UTC. This confirms the missing kickoff values are on duplicate OpenMatchday rows, not on the canonical records.
- Latest FootyNomad + public-source scan run at 2026-11-17 13:42 UTC completed with 39 matches. Its optional FootballCharts probe returned HTTP 429 for Hungary NB I, Latvia, Lithuania and Serbia; FootyNomad and the main scan completed. FootballCharts is an eight-league, owner-only free/private-use fallback with a 25 requests/day no-key limit; current code uses an isolate-local in-memory Map cache and eight parallel calls. This is a reliability risk across cold Edge isolates and must be addressed with durable cross-invocation caching / controlled fetch cadence before relying on it as a robust coverage layer. Never let this optional provider block FootyNomad.
- Public source evaluation: OpenMatchday is free/no-key and daily but has limited competition coverage; OpenFootball is public-domain but only a partial/uneven current-season fixture catalogue; API-Football's 1,200+ competition catalogue is not a no-key solution; third-party Flashscore scraper is unofficial and not approved as a production dependency without terms/reliability review; automated FotMob/SofaScore scraping remains rejected. Official association/league pages have been verified for source discovery but are not yet automated adapters.
- No production data, predictions, coupons, settlements or bankroll were changed during this audit. No new deployment was made.
- Next steps: (1) fix FootballCharts cache/rate-limit behavior or disable its repeated fetches safely; (2) verify the 17 Nov scan continues to maintain 40 canonical fixture predictions with the postponed match handled separately; (3) continue dated FootyNomad source-vs-import reconciliation for all European domestic tiers; (4) complete authenticated UI click-through of Matches and Predictions with the user's existing session. Keep issue #77 open until authenticated UI acceptance is completed. Preserve all historical data.


## Additional tracker evaluation — 2026-11-17 17:10 Europe/Brussels

The following candidates were checked against the existing no-API-key / no-paid-provider project constraint:

| Candidate | Current public facts | Decision for MAIN |
|---|---|---|
| PitchAPI | Official site states 77 leagues, free/no paid tier and unlimited requests, but every call requires an API key. | Best future candidate for xG, shots, lineups and stats if the user explicitly permits a free API key. Not enabled under the current no-key constraint. |
| StrikerAPI | Official docs state 500 free credits/month, every request requires an API key; paid tiers start at $19/month. | Not suitable for full Europe-wide polling; keep disabled and do not consume credits. |
| API-Football | Official coverage lists 1,251 competitions, but the free plan is limited to 100 requests/day and requires an API key. | Catalogue is broad, quota is too small for a frequent all-Europe scan; do not enable under current no-key constraint. |
| Football Charts | No-key tier is limited to 25 requests/day and private/personal use; 8 allowlisted competitions are currently integrated. The 17 Nov scan returned 429 for 4 of 8 leagues. | Keep optional and owner-only only after durable caching and controlled request cadence; never let it block FootyNomad. |
| Flashscore third-party scraper | An unofficial scraper claims broad Flashscore competition coverage and no account/API key. | Do not add as a production dependency until the scraper's terms, source access, uptime, rate limits and redistribution rights are independently cleared. Use Flashscore as a manual verification source only. |
| FotMob / SofaScore | Existing project checks found unstable/restricted automated access; current research does not justify bypassing their controls. | Do not scrape or bypass blocks. |
| Fotbalinfo + Jina Reader | Current test function fetches one hard-coded Slovenian 2. SNL match page through a text proxy. | A one-match parser experiment, not a general European fixture tracker; do not enable for production ingestion. |
| OpenMatchday | Free/no-key daily CSV source with a fixed published competition index; useful for results/history and some fixtures, but not every European league. | Keep as an independent supplemental feed, with date, status and eligibility reconciliation. |

Official provider references checked:
- PitchAPI: https://pitchapi.dev/
- StrikerAPI docs/pricing: https://strikerapi.com/docs and https://strikerapi.com/
- API-Football coverage/pricing: https://www.api-football.com/coverage and https://www.api-football.com/pricing
- Flashscore scraper candidate: https://github.com/clearfetch/flashscore-football-scraper
- OpenMatchday: https://github.com/oladeeayo/open-matchday

No new provider was enabled, no API key was added, and no provider credits were consumed. The current best no-key primary fixture source remains FootyNomad, with OpenMatchday and carefully limited Football Charts as supplemental sources. The 54/55 official source-discovery audit remains distinct from automated importer coverage.


## FootballCharts durable cache deployment — 2026-11-17 17:45 Europe/Brussels

- Fixed the repeated cold-isolate fetch risk. Removed the isolate-local in-memory Map cache and added persistent owner-scoped cache storage in `public.moneyball_provider_cache`.
- Cache key is stable per owner/provider, stores the upcoming fixture set across dates, and filters the requested Europe/Brussels date on read. A successful or partial response is retained for 24 hours. An atomic insert / conditional expired-row update with a five-minute refresh lease prevents concurrent manual scans from issuing duplicate provider batches. Concurrent scans use the cached response (or a pending/stale response) rather than calling FootballCharts again.
- One refresh makes at most eight requests (one per allowlisted league), not eight requests per scan. Provider failure is cached for 24 hours to avoid repeated 429 retries; the primary FootyNomad scan remains independent and catches any optional cache/provider failure.
- The cache table is private per owner: RLS enabled; three owner-only select/insert/update policies; authenticated grants only; no anon/public access and no delete permission. The migration has been applied as Supabase version `20261117163632`.
- GitHub MAIN migration file commit: `60732b238f58edcc61c5c5e57666713b646182c9`. Function source commits: `b257abb189298943ca864e6da664f45e63739179` (durable cache) and `f308c90cd41fd33ad730b7250ac92a46b1027cf7` (date-regex correction).
- Deployed the exact current MAIN `footynomad-sync` source as Supabase Edge Function v102; deployment returned ACTIVE with `verify_jwt=true` preserved. Shared imports were bundled from MAIN. The deployment bundle compiled successfully.
- Database verification: cache table exists, RLS is enabled, three owner policies are present, and no cache rows were created by the deployment itself. This is expected until the next authenticated owner scan. The owner-scoped policy was also checked against a different simulated JWT subject; the other user sees zero rows.
- Production Cloudflare Worker root smoke fetch succeeded: title `MONEYBALL GLOBAL 2.0`, expected Polish landing copy, no fetch errors. No frontend/Worker code changed, so no Cloudflare redeployment was required.
- Current Football Charts official docs confirm the keyless limit is 25 requests/day per IP and the provider updates once daily; free use requires personal/research use and attribution, with no raw-data redistribution. The existing hard owner gate remains; no key or paid plan was added. Source: https://www.football-charts.com/developers
- Not yet proven: an authenticated owner POST scan after v102 deployment, persistence/readback of a real provider cache row, and signed-in visual click-through of Matches/Predictions. Available browser profiles have no recorded sign-in for the Worker domain. Do not claim those acceptance checks passed; keep issue #77 open until the user completes sign-in and the screens are verified.
- No matches, predictions, coupons, settlement rows, or bankroll values were changed.


## Predictor v250 post-deployment performance verification — 2026-11-17 17:39 Europe/Brussels

- Read production Supabase unified logs for `moneyball-predict` function ID `bab9c85c-52da-48ad-9d8b-ae415e84e58a`, comparing v249 and v250 requests from 2026-11-17 13:45–16:39 UTC. The deployment boundary was 14:45 UTC; v250 traffic observed after deployment.
- v249 baseline: 61 requests, 0 non-200 responses, average 3,282.9 ms, p50 1,741 ms, p95 20,296 ms, maximum 30,776 ms.
- v250 after deployment: 113 requests, 0 non-200 responses, average 1,903.6 ms, p50 1,685 ms, p95 3,752 ms, maximum 6,649 ms.
- Observed tail improvement: p95 reduced 81.5%; maximum reduced 78.4%; average reduced 42.0%; median reduced 3.2%. Sample sizes differ (61 vs 113) and this is an observational production comparison, not a controlled benchmark. The evidence strongly supports a reduced long-latency tail after parallel xG archive loading; do not claim every request became faster.
- v250 function logs in the post-deployment window: 0 error-level rows; no logged `unavailable`/`failed` source messages found by the targeted search. Runtime boot/shutdown records include `EarlyDrop`; these are runtime lifecycle events and not treated as request failures. Function HTTP status remained 200 for all 113 observed requests.
- Confirmed scheduled prediction invocations reached deployed version 250 in `eu-west-1` and returned HTTP 200 (e.g. 2026-11-17 16:38:01 UTC, execution_time_ms 1,845). No manual test scan was forced and no prediction, match, coupon, settlement or bankroll data was modified for this check.
- Result: the v250 deployment is not only active but has post-deployment production traffic and a measurable reduction in slow-tail latency. Continue monitoring on subsequent scans; keep the comparison as observational because request mix and cache state are not controlled.


## Cache lease recovery follow-up — 2026-11-17 17:47 Europe/Brussels

- A final failure-mode review found that a worker crash after creating a pending cache row could otherwise leave that pending row fresh for 24 hours. Fixed the lease recovery: a pending row is reclaimed once its five-minute refresh lease expires, using a conditional owner-scoped update; a ready row remains cached for 24 hours.
- Latest MAIN function commit: `c34fb2fd175fb92a3359c0c460a2c09a6a1bb39d`.
- Redeployed the corrected source as `footynomad-sync v103`, ACTIVE, `verify_jwt=true` preserved. Supabase bundling succeeded.
- Rechecked the production function registry: v103 ACTIVE. Rechecked cache table: RLS enabled, three owner-only policies, no production cache rows yet (expected until authenticated owner scan).
- The earlier v102 deployment is superseded; v103 is the current target for the first authenticated scan.
- Still pending: owner-authenticated POST scan and real cache write/read proof, then authenticated UI click-through. No user match, prediction, coupon, settlement or bankroll data changed.


## FootballCharts rate-limit recovery and source coverage audit — 2026-11-17 19:00 Europe/Brussels

- Reviewed live Supabase scan history: the 17 Nov 13:42 UTC owner scan had FootballCharts HTTP 429 for Hungary, Latvia, Lithuania and Serbia while all eight allowlisted requests were launched concurrently. The durable cache table still had zero rows because no authenticated owner scan had been performed after the v104 deployment; this is not evidence of a failed insert.
- Updated MAIN `footynomad-sync`: FootballCharts requests now run with concurrency 2. A complete cache snapshot remains valid 24 hours; partial/error snapshots are marked `partial` and expire after 12 hours, so they are served as stale data and can be retried after expiry rather than being frozen for 24 hours.
- Provider catalogue research: FootballCharts exposes 98 leagues in 44 countries, but its no-key quota is 25 requests/day/IP and its free key/app terms do not justify expanding to all 98 calls. The existing eight-competition list remains an optional sample only, not full European coverage. The out-of-scope Azerbaijan entry was replaced with Austria 2. Liga.
- FootyCheck public index claims 149 countries and 776 leagues in a rolling 7-day index. No stable public API or clear automated-ingestion permission was verified; discovery/reconciliation candidate only, not enabled for production scraping.
- OpenMatchday public repository documents 75 competitions with daily CSV refresh; useful supplemental source, but the provider explicitly documents uneven fixture/stat coverage. Not full Europe by itself.
- Moneyball CI run `44152983223` for commit `471e755f0f110664558839417736ee8b3cda155b`: SUCCESS. Cloudflare MAIN deploy run `44152983292`: SUCCESS.
- Follow-up commit `13e72a479299da3ce2324786912e556728514901` replaces Azerbaijan with Austria 2. Liga; CI/deploy are pending at this note.
- Supabase cron job `moneyball-global-free-footynomad` is active on `1,16,31,46 * * * *`; the last ten recorded cron executions all show `succeeded`.
- Detailed audit: `docs/FOOTBALLCHARTS_RATE_LIMIT_RECOVERY_AND_SOURCE_AUDIT_2026-11-17.md`.
- Remaining acceptance: wait for the follow-up CI/deploy, deploy the verified MAIN `footynomad-sync` source to Supabase preserving `verify_jwt=true`, then authenticate with the user's existing MAIN session to prove cache write/hit and visually verify Matches/Predictions. Issue #77 stays OPEN. No matches, predictions, coupons, settlements, bankroll or historical data were changed.


## FootballCharts recovery deployed and 17 Nov feed reconciled — 2026-11-17 19:05 Europe/Brussels

- Follow-up commit `13e72a479299da3ce2324786912e556728514901` replaced out-of-scope Azerbaijan with Austria 2. Liga. Moneyball CI `44153149957` and Cloudflare MAIN deploy `44153150085` both SUCCESS.
- Supabase Edge Function `footynomad-sync v105` deployed ACTIVE with `verify_jwt=true`; retrieved deployed source confirms concurrency 2, 12h partial-cache expiry, Austria 2. Liga and no Azerbaijan provider call.
- Production feed table for Brussels date 2026-11-17: 31 eligible senior men's domestic fixtures, 4 countries, 9 leagues, all scheduled: England 21, France National 2 1, Northern Ireland Championship 2, Scotland Lowland League 7. Reserve-team Celtic II excluded. This agrees with independent FootyCheck public fixture page after applying MONEYBALL's exclusions.
- Scheduled `moneyball-global-free-footynomad` cron remains active every 15 minutes; last 10 recorded cron executions succeeded.
- Durable FootballCharts cache still has 0 rows, expected until a real authenticated owner POST scan after v105. The second-invocation cache-hit test is therefore still pending.
- Browser profile inventory has no saved sign-in for the Cloudflare Worker domain. Signed-in Matches/Predictions click-through remains pending. Issue #77 stays OPEN.
- Detailed evidence: `docs/FOOTBALLCHARTS_RATE_LIMIT_RECOVERY_AND_SOURCE_AUDIT_2026-11-17.md`.
- No match, prediction, coupon, settlement, bankroll or historical data was changed during this audit.


## 2026-11-18 — Full production MAIN audit after morning scan

### Repository, CI and production Worker
- Work remained exclusively on `damianwalus3-jpg/moneyball-global`, branch `main`.
- Latest HEAD: `18b6df92900c466b716d0be96eda1735528656ff`.
- Moneyball CI `44291149679` SUCCESS; Cloudflare deploy `44291149555` SUCCESS. The full CI run recorded 99/99 tests passed, Deno Edge type checks, TypeScript and build passed.
- Production URL: https://moneyball-global.damianwalus3.workers.dev/
- Smoke results: root loads with title MONEYBALL GLOBAL 2.0; metadata reports `europe-m49-men-domestic-tier1-2-2026-11-18`; `/login` renders; unauthenticated `/panel` returns `login_required`. This is a shell/auth smoke test, not authenticated UI E2E.

### Production migrations and strict scope
Applied migration ledger entries:
1. `20261118105302 expand_european_scan_scope_to_women_reserves_and_uefa_nations_league`
2. `20261118105631 restore_strict_m49_mens_tier12_scope`
3. `20261118105640 fix_provider_cache_rls_and_manual_scan_scope`
4. `20261118110428 revoke_coupon_leg_guard_rpc_access`

The first migration temporarily widened helper scope as required by the repository's ordered migration chain; the strict M49 men's tier 1/2 migration was applied immediately afterward. No scan or candidate-generation action occurred in between. The final database state is strict: geographic Europe M49, explicit men's gender, domestic national league tiers 1/2 only; excludes cups, UEFA competitions, national teams, women, youth, academies, reserves and lower tiers. Existing historical matches/predictions remain untouched.

The strict SQL scope migration initially failed validation because accented Spanish RFEF labels (e.g. Segunda/Tercera División RFEF) could pass the SQL helper. Added a general RFEF exclusion, aligned with existing normalized frontend/Edge checks, and added a frontend Tercera RFEF regression assertion. Validation then passed. Apostrophes in SQL error strings were escaped. The broad migration's `women's` assertion string was also escaped before application.

The new `moneyball_manual_prediction_scan_page` RPC uses the strict helper. The matches/predictions BEFORE INSERT guards remain active. Coupon-leg scope trigger remains attached to INSERT and association-field updates only; settlement status updates are not intercepted. Odds locking remains separate.

### Import, scan state and coverage
- 18 Nov 08:00 scheduled import was logged on predictor v250 and public-sources v66:
  - `ok=true`
  - `feed_rows=30`
  - `public_rows=0`
  - `eligible_rows=30` (the old v250 importer filter, before v251 deployment)
  - `inserted=8`, `skipped_existing=22`
  - `deduplicated_candidates=0`
  - `source_counts={FootyNomad:30}`
  - `feed_error=null`, `public_source_error=null`
- 18 Nov scan-state row: completed, lease token/until null, 30 fixtures processed, no error, next scan at 14:00 UTC / 15:00 Brussels.
- Active functions now: predictor v251, public-sources v66, results-sync v73, MoviOdds sync v7, FootyNomad sync v107. The 15:00 scan is expected to use v251/v66; it has not yet run in this audit. Do not manually invoke the scan or bypass cooldown.
- Raw 18 Nov `moneyball_global_fixture_feed`: 31 rows, 1 eligible under the strict helper, 30 out of scope. Raw `matches`: 114, 1 eligible, zero duplicate Brussels-date/home/away groups.
- Latest `moneyball_global_scan_runs` feed-cache row: 30 raw fixtures, 1 strict-scope eligible. Separate legacy `scan_runs` row: 55 raw matches, PARTIAL, only 1 strict-scope eligible. Legacy notes explicitly include all domestic tiers, women's leagues, reserves and a separate UEFA Nations League check; its 0 EUR TEST paper coupon remains historical. None of the out-of-scope rows are used as application candidates.
- The only eligible match is FK Romanija Pale vs Kozara Gradiška, Bosnia 1st League RS, men's, scheduled 18 Nov 13:00 Brussels. It has 12 predictions: 1X2=1, Double Chance=3, GOALS=8. All are ODRZUCONY. Evidence: PARTIAL_VERIFIED_HISTORY, model coverage 75, ten history matches for each team, rationale and data source present. No market odds or confirmed bookmaker prices. `xg_used=false`; no real xG fields/sources. No baseline-only row is qualified.
- The remaining raw predictions are preserved but excluded from today's app views, statistics and coupon generator by the strict frontend/RPC scope.

### Odds and provider safety
- 18 Nov `provider_odds`: zero rows; `odds_snapshots`: zero manual rows. No fresh prematch Belgian bookmaker quote exists; no selection can be promoted and no new coupon should be generated.
- Manual odds form code requires odds > 1, bookmaker, HTTP(S) source URL and capture time within six hours. Promotion additionally requires the complete evidence/model gates; only then are verdict/decision status promoted and EUR 4 stake/potential return recalculated. Manual quote merge in predictor preserves valid manual quotes. No manual quote was added in this audit.
- MoviOdds v7 GET health returns `key_configured=false`. Source code returns skipped before provider network request if `MOVIODDS_API_KEY` is absent; no POST was run and no provider request/500 was observed. No paid key or provider was added.
- TipsAudit fair odds are not treated as payout/bookmaker odds.

### Coupons and bankroll
- Counts: 10 coupons, 25 legs, 9 bankroll transactions.
- Historical records are preserved: legacy TEST coupons, EUR 5 historical MAIN single, and the 18 Nov 0 EUR TEST paper coupon are not rewritten. The 12 Nov TEST coupon marked won still has no odds/potential return and no return transaction; leave incomplete, do not invent a payout.
- The two historical EUR 4 three-leg TEST coupons have returns EUR 4.36 and EUR 6.07; they remain TEST history, not reclassified as official MEGA/EXTRA.
- Finance audit used separate pre-aggregated leg and ledger CTEs (no 1:N fan-out): deposit EUR 91.60, stakes EUR 23.00, returns EUR 15.68, current balance EUR 84.28; 9 transactions, zero balance_after mismatches, zero coupons with duplicate stake/return transactions.
- `coupon_legs.match_id` is NOT NULL; unique index `coupon_legs_unique_coupon_match_idx(coupon_id,match_id)`; zero null IDs, duplicate coupon/match groups or duplicate leg numbers.
- New MAIN single flow remains target_legs=1, one leg, EUR 4 and recordStake=true. New AKO flow remains exactly 3 distinct matches, EUR 4, one stake and at most one return. No new official coupon was created because there are no fresh odds.
- New TEST creation is blocked by the UI, `validateNewCouponType`/save helper and database trigger. Existing TEST coupon updates with unchanged type remain allowed; trigger does not block historical settlement/status updates. The coupon-leg guard is not fired for settlement status changes.
- Coupon generator now offers only MEGA/EXTRA; MAIN single is separate. Added a per-coupon Szczegóły dialog exposing match, market, rationale, data source, model type/coverage, form, xG flags, bookmaker/source/timestamp/URL, result and finance summary.

### Security, performance and health
- Revoked `EXECUTE` on `public.moneyball_guard_coupon_leg_scope()` from PUBLIC, anon and authenticated; service_role retains execute. Privileges verified false/false/true respectively. Rollback-only no-op update verified the existing trigger still invokes the function.
- Provider-cache policies now use scalar `(select auth.uid())`; auth_rls_initplan warning disappeared.
- Security advisor remaining findings: five RLS-enabled service-only tables with no client policies (intentional); pg_net in public schema; six authenticated SECURITY DEFINER RPCs that are intentionally owner-scoped; leaked-password protection disabled in Auth. No public policies added.
- Performance advisor: 25 unused-index notices remain. No index dropped because EXPLAIN and real workload evidence are required. Health advisor: no findings.

### Results sync and outstanding work
- Results-sync v73 at 07:00 UTC fetched 185 FootyNomad fixtures for 18 Nov; 0 matches matched, 0 results saved, 0 predictions/coupon legs settled, 0 errors. Financial reconciliation checked 7 coupons, 0 failures. No new verified result was available; this is not a sync failure.
- Open: inspect the 18 Nov 15:00 scheduled predictor scan for v251/v66, `public_source_error=null` and no HTTP 401; verify eligible count is strict and no out-of-scope inserts occur.
- Open: authenticated browser E2E for saving and settling a MAIN single and a three-leg AKO, including bankroll and statistics refresh. Previous rollback-only SQL tests passed; do not repeat absent regression.
- Open: coverage remains limited by lack of fresh bookmaker odds and real xG/confirmed lineups. No picks are selected. Project is NOT complete.

## Dashboard CTA — app-selected matches (2026-11-18)
- Root cause of the missing button: the earlier Stage 139 implementation was committed only to the standalone `moneyball-rebuild` branch. That branch has no `.github/workflows/deploy-cloudflare.yml`; it was not evidence of a production deployment. The repository's default branch is `main`, and its Cloudflare production workflow explicitly deploys on pushes to `main`.
- Implemented the actual production panel in `src/routes/_authenticated/panel.tsx`: a prominent full-width button labelled **Mecze wytypowane przez aplikację** appears immediately below the page header and scrolls to the existing selected-picks section. The section has a stable `wybrane-typy` anchor and is titled **Mecze wytypowane i wybrane przez aplikację**.
- The destination uses the existing authenticated, date-scoped `dashboardSelectedPicksQuery` and `moneyball_dashboard_selected_picks()` RPC. Each selected model pick already displays the exact market and selection, the stored probability, the saved rationale, source/data-coverage details, and settlement state. No new prediction or betting logic was added; no history, coupons, settlements or bankroll were changed.
- Commits: `9f7e6ffa731415b8f500c24e2a7a6b70345c1130` (initial CTA and section heading); `b488d01ff0c8a993e8b45a9cd0626dc5da0fcfca` (move CTA to a prominent full-width position immediately below the header).
- Verified by re-fetching `main/src/routes/_authenticated/panel.tsx`: button label, destination anchor and heading are present in the committed file. Combined status currently reports only the unrelated Vercel rate-limit failure; the GitHub connector did not expose a Cloudflare workflow run/status yet. **Do not claim production deployment or Android visual confirmation until Cloudflare MAIN deploy and live page are verified.**


## 2026-11-18 — predictor 500 regression: trigger NEW.kickoff_at on predictions

- Production audit on Supabase project `gzgeklcukrclgwbsmbsp` (the project pinned by `supabase/config.toml`) found scheduled `moneyball-predict v251` requests failing with PostgreSQL error: `record "new" has no field "kickoff_at"`. The failures occurred during prediction writes; the scheduler state was left `running` with zero completed batches/fixtures and a five-minute lease.
- Root cause: `moneyball_guard_european_top_two_insert_scope()` used one combined condition checking `TG_TABLE_NAME = 'matches'` and then accessing `NEW.kickoff_at` / `NEW.kickoff_date`. PostgreSQL may reorder boolean evaluation, so a `predictions` trigger record could still evaluate match-only fields that do not exist on that record.
- Applied production migration `20261118194635_fix_prediction_scope_guard_record_field_access`. The guard now accesses kickoff fields only inside a separate nested PL/pgSQL branch entered when `TG_TABLE_NAME = 'matches'`. All existing Europe M49 / men's domestic tier 1-2 / OpenMatchday checks, date/team duplicate locking, and insert-only behavior are preserved.
- Regression verification: a rollback-safe duplicate INSERT against an existing eligible prediction passed through the prediction trigger without the missing-field error; `ON CONFLICT DO NOTHING` inserted zero rows. No match, prediction, coupon, settlement, bankroll or historical record was changed by the test.
- Migration source committed to MAIN at `supabase/migrations/20261118194635_fix_prediction_scope_guard_record_field_access.sql`.
- GitHub commit: `ec045424d7073da880f93b709839a1af9028b084`. Moneyball CI run `44383849914` SUCCESS; Cloudflare MAIN deploy run `44383849917` SUCCESS (including the Deploy to Cloudflare Workers step).
- Post-migration logs show no further `moneyball-predict` 500 error in the inspected interval after the migration was applied. The scan-state row still showed the prior five-minute lease at the time of this note; do not manually bypass the lease. Recheck automatic scheduler recovery after lease expiry and confirm the next batch completes before marking this incident fully closed.
- No Vercel, TEST branch, Lovable, paid API key, or alternate hosting was used. Project remains NOT complete; continue the scheduled-scan recovery check and authenticated UI E2E.


## 2026-11-18 — all senior European domestic tiers restored

- The user's standing requirement is to scan European domestic leagues across all senior levels, not stop at tiers 1–2. Production previously had a strict M49 men's tier 1/2 predicate despite FootyNomad already returning lower-tier fixtures.
- Updated scheduled prediction eligibility for non-OpenMatchday sources, results sync, and MoviOdds odds sync to use the existing isEligibleDomesticSeniorLeague helper. OpenMatchday remains limited to the tier metadata actually published in its catalogue (currently tiers 1–2); no unsupported OpenMatchday lower-tier fixtures are fabricated.
- Expanded the legacy SQL compatibility predicate moneyball_is_european_top_two_league to all geographic-European senior men's domestic league tiers. The legacy function name remains for compatibility. Cups, international competitions, women's competitions, youth/development and reserve teams remain excluded; the geographic-Europe country predicate remains in force.
- Removed the scheduled/manual scan-page regex that inspected a concatenation of competition + team names for the tokens ii/iii. That incorrectly rejected valid competitions such as Polish III Liga. Both scan pages now rely on the shared eligibility predicate for exclusions.
- Fixed the uppercase women's-team suffix test in SQL: it is case-sensitive and matches a standalone uppercase W; lowercase final w in names such as Barycz Sułów is no longer misclassified. The actual women's marker and reserve/youth exclusions remain active.
- Production verification on the 2026-11-18 FootyNomad feed: 32 feed rows; 32 pass all-tier league scope; 32 pass senior-men match scope. Before expansion, only 2 passed. The 32 included 27 scheduled-status rows and 5 finished rows, but by the verification time all 32 kickoff times had passed; therefore no match was future-eligible and zero selected picks was expected. No coupon was created automatically.
- The 19:52 UTC scheduled recovery batch (after the earlier trigger fix) completed successfully with 2 fixtures under the old tier 1/2 scope, 13 predictions created and 11 updated, zero selected. The kickoff_at 500 did not recur. The widened scope applies to subsequent scans; do not treat that earlier 2-fixture batch as proof that all 32 have been re-predicted.
- Production migrations applied: 20261118195523_expand_european_scope_to_all_senior_domestic_tiers, 20261118195610_fix_accented_team_name_w_suffix_scope_false_positive, and 20261118195739_remove_tier_marker_false_exclusions_from_prediction_scan_pages.
- Source migrations are being committed to MAIN. The code-only CI for all-tier predictor/results/odds changes passed; the final Cloudflare deployment and final docs/migration commit must be verified before calling this stage deployed.
- No existing match, prediction, coupon, settlement, bankroll or historical row was deleted or rewritten by the scope migrations. No auto-coupon behavior was introduced. Project remains NOT complete; next verify final MAIN deploy, then ensure the next scheduled scan imports and predicts all eligible senior European fixtures with evidence gates intact.


## 2026-11-18 — frontend all-tier parity and provider-label hardening

- The frontend had a remaining strict-tier filter in src/lib/domain.ts: non-OpenMatchday fixtures were still checked with isEuropeanTopTwoLeague even after the backend was widened. Updated isEligibleEuropeanMatch and isEuropeanDomesticLeague to use the shared isEligibleDomesticSeniorLeague predicate. OpenMatchday remains constrained to the tier folder IDs published by that source (tiers 1–2).
- Frontend team-name exclusions now reuse the shared isWomensTeam / isExcludedSeniorTeam helpers. The uppercase standalone W marker remains case-sensitive; lowercase w in Barycz Sułów is accepted.
- CI caught a missing alias in the all-tier generic league marker (Lithuanian TOPLYGA). The shared helper now also falls back to the complete established top-tier alias catalogue, while retaining generic markers for lower tiers. Additional aliases cover TOPLYGA, Kakkonen, Ykkosliiga/Ykkönen, Campionato, Superiore, Ligat, Dasta, Cymru and related domestic labels.
- Added localized cup exclusions (Kupa, Puchar, Cupa, Taça/Taca) so broad all-tier matching does not admit those cup competitions.
- Production SQL migration applied: 20261118200217_align_all_tier_scope_aliases_and_localized_cup_exclusions. Regression checks cover TOPLYGA, Kakkonen, Campionato Sammarinese and localized cup exclusions.
- Latest main code commit 362b3cb0e846f86b6efbdc2347b11c11601cf941 still had a CI failure because TOPLYGA alias fallback was added immediately afterward; final CI and Cloudflare deploy must be verified on the follow-up commit before calling this stage deployed.
- No historical data, predictions, coupons, settlements or bankroll records were deleted or rewritten. Project remains NOT complete; after CI/deploy pass, verify the next scheduled scan and authenticated MAIN panel for all senior European tiers.


## 2026-11-18 — final all-tier UI parity and type-check follow-up

- The frontend eligibility filter now uses the shared all-tier senior-European predicate for non-OpenMatchday sources; OpenMatchday stays restricted to its published tier 1/2 folder metadata. The shared women's/reserve-team helpers are reused in the UI so the lowercase final w in Barycz Sułów is not mistaken for a standalone uppercase W.
- The Deno/Vitest test suite passed 99/99 after the all-tier UI change. Strict TypeScript then caught a pre-existing unsafe array access in the imported shared helper (OpenMatchday folder split index); changed it to a null-safe optional access before final verification.
- All-tier source helper recognizes existing top-tier aliases as well as lower tiers; exclusions include localized cup labels (Kupa, Puchar, Cupa, Taça/Taca) and exhibition Premier League Summer Series.
- Production SQL migration applied: 20261118200355_exclude_premier_league_summer_series_from_senior_scope. The migration source is being committed alongside the TypeScript follow-up.
- No match, prediction, coupon, settlement, bankroll or historical row was modified by these eligibility-only changes. No auto-coupon was created. Final CI, TypeScript, build and Cloudflare MAIN deployment must pass on the follow-up commit before this stage is marked deployed.


## 2026-11-18 — all-tier European scope release verified on MAIN

- Final source commit: 54108b1de8e9b4fa26d9eea0772d4656e5ca04ec on branch main.
- Moneyball CI run 44387245269: SUCCESS. Geographic scope tests, all-tier domestic league tests, results-sync scope tests, shared team normalization, MoviOdds guard, edge-function type checks, Vitest suite, TypeScript check and production build all passed.
- Cloudflare production deployment run 44387245325: SUCCESS. The final Deploy to Cloudflare Workers step completed successfully.
- Production migrations are represented in main: 20261118194635_fix_prediction_scope_guard_record_field_access; 20261118195523_expand_european_scope_to_all_senior_domestic_tiers; 20261118195610_fix_accented_team_name_w_suffix_scope_false_positive; 20261118195739_remove_tier_marker_false_exclusions_from_prediction_scan_pages; 20261118200217_align_all_tier_scope_aliases_and_localized_cup_exclusions; 20261118200355_exclude_premier_league_summer_series_from_senior_scope.
- Current all-tier scope is consistent across scheduled prediction import, result sync, odds sync, manual/scheduled scan-page SQL predicates, and frontend match eligibility. OpenMatchday is still source-limited to its published tier 1/2 folder metadata; FootyNomad is the primary lower-tier fixture source.
- Final database check: the 2026-11-18 FootyNomad feed had 32 rows; all 32 passed the geographic-European senior-men eligibility predicate after fixes. This was a historical date at verification time: all 32 kickoff times had passed, so zero future-eligible picks was correct. The 19:52 UTC recovery scan had completed under the old narrow filter before expansion and is not evidence that all 32 were re-predicted. Do not retroactively generate pre-match picks after kickoff.
- Source research: OpenMatchday is a free keyless daily CSV source with 75 competitions, but detailed statistics are present for only a minority of rows and it does not provide xG, lineups, injuries or odds. OpenFootball offers public-domain fixtures/results including some lower tiers (for example English League One/Two and German 3. Liga), but its upstream data is community-maintained and updates are not guaranteed on a fixed schedule. Keep FootyNomad primary for current broad fixture discovery and use public history only when the match/team mapping is verified.
- No paid API keys, Vercel, TEST branch, Lovable or alternate hosting were used. No existing match, prediction, coupon, settlement, bankroll or historical row was deleted or rewritten; no coupon was created automatically.
- Live UI visual verification remains outstanding because the free browser-fetch allowance was exhausted. Source code is in main and the Cloudflare deploy succeeded, but do not claim an Android visual check. The next daily scan at 08:00 Europe/Brussels is the first scheduled run that can verify all-tier ingestion on a fresh match date; the 08:15 audit remains active.
- Project is NOT complete. Next steps: verify the 08:00 all-tier scan and 08:15 audit; inspect lower-tier history coverage and ensure missing evidence stays ODRZUCONY; verify the selected-picks panel on authenticated production MAIN.


## 2026-11-18 — final CI and production confirmation

- Final code commit 54108b1de8e9b4fa26d9eea0772d4656e5ca04ec passed Moneyball CI run 44387245269 and Cloudflare production deploy run 44387245325.
- Final documentation/migration commit 196fac28006357d88a4259ec1639212b09d1af49 also passed Moneyball CI run 44387521839 and Cloudflare production deploy run 44387521687; the deploy job's Deploy to Cloudflare Workers step is SUCCESS.
- Verified OpenMatchday remains limited to its source catalogue tiers (ENG_1=true, ENG_2=true, ENG_3=false) while FootyNomad lower-tier fixtures pass the all-tier predicate.
- Verified all 32 fixtures in the 2026-11-18 FootyNomad feed pass the production senior-men European scope. There were zero future-eligible fixtures at verification time, so no selected pick or coupon was expected.
- All six production migrations listed in the preceding section are committed on MAIN and recorded as applied in Supabase. The app code, DB predicates, scan-page RPCs, result sync, odds sync and frontend eligibility now agree on all senior European domestic tiers.
- Remaining verification is operational, not a known code failure: the next 08:00 Europe/Brussels daily scan and 08:15 audit must confirm the widened scope against a fresh future match date. Authenticated visual confirmation of the selected-picks panel is still pending; no claim of Android visual verification is made.


## 2026-11-18 — UI sorting and odds-source audit

- Match list now offers explicit sorting by kickoff time (default), selected-pick confidence, league A–Z, and teams A–Z. Confidence values are precomputed once per match to avoid repeated full prediction scans inside the comparator.
- Navigation reordered to match the daily workflow: dashboard, fixtures, prediction markets, coupons, tracker, results, history, statistics, settings. Mobile primary navigation now prioritizes dashboard, fixtures, coupons, tracker and history.
- Production odds audit: `provider_odds` contains 219,022 historical quote rows across 286 matches, but zero quotes are fresh within 6 hours or 24 hours. Latest captured quote is 2026-11-16 02:11:13 UTC. Do not display these as current prices or use them to validate a present-day coupon.
- MoviOdds sync cron job 10 remains deliberately disabled because `MOVIODDS_API_KEY` is not configured. Do not reactivate it without a valid provider credential and a successful dry-run. The provider docs currently advertise a free API key, but the service still requires that key in the `X-API-Key` header.
- Public odds-source research: MoviOdds publishes bet365 REST/WebSocket odds and a free-key tier; The Odds API has a 500-credit/month free plan and requires an API key; API-Football pre-match odds also require an API key and are refreshed every 3 hours. These are integration candidates, not proof that any quote is currently available for a given fixture.
- Current quote confirmation policy remains strict: bookmaker must be an approved Belgian book (Bwin, Unibet, Ladbrokes, Circus, betFIRST), quote must be prematch, unsuspended, correctly mapped, and timestamp-fresh. MoviOdds bet365 quotes alone do not satisfy the Belgian bookmaker confirmation rule.
- External authenticated browser inspection could not be completed in this session. GitHub CI and Cloudflare deployment must be checked for the new UI commits; no live visual test is claimed.

## Final deployment verification — 2026-12-16 18:12 Europe/Brussels

- PR #101 was merged into `main` using squash merge.
- Final production commit: `2c8c166575248c4b91583e187cecdf522610d261`.
- Moneyball CI push run `49868269920`: SUCCESS (tests, TypeScript, build and Wrangler dry-run).
- Cloudflare deploy run `49868269789`: SUCCESS. The Cloudflare deploy job completed both `Deploy to Cloudflare Workers` and `Verify all four production D1 databases and seven migrations` successfully.
- Live production health endpoint rechecked after deployment: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds databases all ready, each 7/7 migrations, no missing tables.
- No D1 migrations or user-data changes were part of this fix.
- The new API-Football diagnostics are deployed. **Authenticated end-to-end odds import is still not verified** because the scan endpoint requires the user's existing signed-in session and cannot be safely called anonymously. Do not ask for password or API key. The next step is exactly one user-initiated scan from the authenticated `/mecze` screen; the new report will show API status, plan, subscription and quota fields, provider fixture counts, matched fixtures, bookmaker counts, imported mapped quotes and a safe diagnostic code.
- Do not claim that the original `provider_error` is resolved at provider runtime until this authenticated scan returns `checked`/a diagnostic and fresh Belgian quote count is inspected. If the code is `RATE_LIMIT` and mentions firewall/shared IP, investigate fixed-egress provider relay; do not loop paid scans.

## Follow-up quota-header correction — 2026-12-16

- PR #102 merged to `main`; commit: `6915714e287bb4c8e8f1fd9e00511c9fafe0d3a2`.
- Corrected the per-minute remaining quota header reader to use API-FOOTBALL's documented `X-RateLimit-Remaining` response header; added unit coverage for numeric, zero, absent and invalid values.
- Moneyball CI run `49870324221`: SUCCESS. Tests, TypeScript, build and Wrangler dry-run all passed.
- Cloudflare deploy workflow run `49870324259`: SUCCESS, including deploy and all-four-D1/seven-migration health verification.
- Fresh live health after this deployment: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds all ready, 7/7 migrations, zero missing tables.
- GitHub also received a separate failed `Workers Builds: moneyball-global` check (Cloudflare build ID `898fc6c0-5390-412a-8643-a7ec70b222b9`). Its GitHub summary contains only the dashboard link, no reason or annotations. This is distinct from the successful Nitro/Wrangler deploy workflow and the live health endpoint, both of which succeeded. Investigate the Cloudflare dashboard build separately when authenticated access is available; do not describe the live Worker as unavailable.
- Still pending: one authenticated user-initiated scan from `/mecze` to validate API-Football at runtime. Inspect its new diagnostic code, account/plan and quota, provider fixture counts, matched fixtures, bookmakers and mapped quotes. Never request the API key or password in chat. Do not retry repeatedly.
- Provider documentation warns that shared serverless outbound IPs, including Cloudflare Workers, can trigger IP/firewall throttling even when the API key still has quota. If the scan diagnoses `RATE_LIMIT`/firewall, assess a fixed-egress relay rather than repeatedly retrying from Workers.

## Provider fixture matching repair — 2026-12-16 20:xx Europe/Brussels

### User evidence
- User shared the scan report: API-Football browser request succeeded and returned 100 odds fixture records, but 0 matched FootyNomad's 3 matches. Fresh odds remained 0, 9 predictions were rejected. Example FootyNomad fixture shown: `Loznica — Metalac GM` (already finished at 17:00).
- This confirmed the browser-direct transport itself was working; remaining issue was fixture crosswalk and the scan including started/finished matches.

### Repair deployed
- PR #108 merged; production commit `61f9df2d2841843a543a3498df24c8c8050ef137`.
- Added `server/utils/api-football-team-matching.ts` with conservative cross-provider team matching:
  - normalize accents/diacritics;
  - strip club prefixes FK/OFK/NK/FC/CF/SC/AC/AFC/Club;
  - transliterate Serbian Cyrillic to Latin;
  - handle initials such as `Metalac GM` ↔ `Metalac Gornji Milanovac`;
  - avoid generic-only false matches such as Manchester City vs Leicester City and United vs Manchester United;
  - require ordered home+away pair, within the existing 4-hour kickoff tolerance; choose nearest kickoff.
- Odds matching now counts teams independently of kickoff and separates team-name matches from kickoff-time mismatches. If still unmatched, report lists up to five sample provider team pairs. Scan diagnostics include team-name count, time mismatch count, started/finished fixture count, provider count, matched count, bookmaker count and mapped quote count.
- FootyNomad scan now creates new predictions only for future fixtures whose status is `scheduled`; live, finished, postponed and cancelled matches are not given new pre-match predictions. Existing rows/history are not deleted.
- CI Deno check reliability repaired: because the repo uses Bun's frozen lockfile, CI now uses Deno `--node-modules-dir=manual` and installs pinned `openai@4.52.5` with `bun add --no-save` to satisfy Supabase Edge Runtime type declarations without modifying package.json or bun.lock.
- Fixed a pre-existing TS error in `wyniki.tsx` by passing an empty variables object to the zero-input `useAction` mutation.

### Verification
- PR #108: merged.
- Validate CI run `49884578156`: SUCCESS; 182/182 Vitest tests passed, Supabase Edge function Deno type-check passed, TypeScript passed, build passed, Wrangler dry-run passed.
- Cloudflare deploy run `49884968752`: SUCCESS, including deploy and all four production D1 database checks (7/7 migrations each, no missing tables).
- Fresh live `/api/d1/health`: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, schema ready, all four D1 databases ready with 7/7 migrations. No migration or existing data change was involved in this repair.

### Still pending — real provider scan
- Browser API success is already evidenced by user's 100 returned positions. However a post-fix scan has **not** yet been run; do not claim new quotes imported.
- User should not scan again if no upcoming games remain today. At next available day with future European fixtures, use the saved device-local key and run exactly one scan. Do not repeatedly consume the paid API quota.
- Success criteria: `matched_fixtures > 0`, `fresh_belgian_quotes > 0`, and inspect bookmaker + market coverage. If no fixture match remains, the report now exposes sample API team pairs and distinguishes team-name vs kickoff mismatch.
- Existing approval gates remain untouched: fresh confirmed Belgian quotes, Poisson coverage/probability, +3% EV, and fixed €5 coupon stake. No odds are fabricated and no gates are bypassed.


## 2026-12-16 — All-European scan and immutable odds deployed

- Current production main commit: 314f78e10f19eb9adbe418fadc376d4514b823a1.
- The feature now scans all eligible geographic-European domestic senior men's league tiers via direct browser API-Football fixtures, then retrieves paginated odds and matches them by provider fixture ID; safe team-name/kickoff matching is fallback only.
- Spain / Tercera Federación is recognized by the shared domestic-league predicate. The regression test is present.
- First confirmed, unsuspended prematch quote from Bwin, Unibet, Ladbrokes, Circus or betFIRST is frozen per match/market/selection; later scans reuse the same price. €5 fixed virtual stake; evidence/history, probability and EV +3% gates remain in force.
- API key remains in browser localStorage and never enters Moneyball POST payload or D1. Auto-scan runs on app opening once per Brussels day, not in the background.
- Moneyball CI run 49894746827: SUCCESS; 196/196 Vitest tests passed (28/28 files), geographic and all-tier scope tests, Deno Edge function type-check, TypeScript, build and Wrangler dry-run all passed.
- Cloudflare deploy run 49894746971: SUCCESS. Worker URL: https://moneyball-global.damianwalus3.workers.dev. Version ID: 7b538bfc-71e0-424a-9e04-f6810f241bfa. Post-deploy health: ok=true, auth_crypto_ready=true, api_football_key_configured=true, schema_ready=true. All four D1 databases ready with 7/7 migrations and no missing tables.
- This proves the Worker release and schema health, not an authenticated end-to-end bookmaker import. API health reports transport=direct as its server fallback; the actual scan should report browser transport when initiated from /mecze.
- D1 production cutover and user-data migration are still false. Do not claim that Supabase user data has been migrated or that D1 is the only source of truth.
- A follow-up audit found that the first implementation loaded existing matches only from today's date. A postponed API-Football match could therefore create a second internal match row after a date change, splitting its prediction history and odds lock. The follow-up branch fix/rescheduled-fixture-stable-id-20261216 widens lookup to existing API-Football match identities across dates and preserves the stable provider ID.
- The next acceptance check is one user-initiated scan from the authenticated Android /mecze screen on a day with upcoming eligible fixtures; inspect matched fixtures, exact ID matches, approved Belgian bookmakers, mapped quotes and fresh confirmed prices. Never ask the user to paste the key into chat or repeat the paid scan unnecessarily.

## Final follow-up — PR #113 merged and deployed (2026-12-16)

- Follow-up PR #113 is merged as `42845f91a095c629ac0748de4ae23a0234e9feec`. The API-Football match lookup now finds the same source + stable fixture ID across Brussels calendar dates, so rescheduled fixtures update the prior row and retain their predictions/locked price.
- Latest production main docs checkpoint commit: `84ae31154487f66dcedfd5b340a2855e5fedb434`; detailed current checkpoint: `docs/MONEYBALL_EUROPEAN_SCAN_ODDS_LOCK_CHECKPOINT_2026-12-16.md`.
- Post-merge Moneyball CI run `49895636725`: SUCCESS; 199/199 tests across 29/29 Vitest files; Deno scope/type checks, TypeScript, build and Wrangler dry-run all passed.
- Post-merge Cloudflare deploy run `49895636305`: SUCCESS; production Worker version `17953b73-840c-40b6-8179-707045f8834a` live at https://moneyball-global.damianwalus3.workers.dev.
- Deployment health: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, API-Football key configured. Main, predictions_a, predictions_b and odds D1 databases each ready with 7/7 migrations and no missing tables.
- This does not prove a live user-authenticated bookmaker scan. `production_cutover=false` and `user_data_migrated=false` remain unchanged. Next operational proof is one scan from the authenticated Android `/mecze` page using the API key already saved locally; record exact fixture matches and confirmed Belgian quotes. Never request the key in chat.

## Final deployment update — 2026-12-16 20:22 Europe/Brussels

- Current production main commit: 42845f91a095c629ac0748de4ae23a0234e9feec.
- PR #110 (full European daily scan + first-confirmed odds lock) merged as 314f78e10f19eb9adbe418fadc376d4514b823a1; its CI completed with all 196 tests, Deno shared-scope/Edge Function checks, TypeScript, build and Wrangler dry-run passing. Deploy run 49894746971 succeeded.
- PR #114 merged as 7edef6b6ed91980f973ca162f86a1ac751830c60. It fixes the same-day auto-scan version gate: when today's existing record is still from legacy FootyNomad + D1 Poisson, opening /mecze triggers the new API-Football Europe + D1 Poisson scan once. The new source is then recognized and not automatically repeated again that day. It has passing CI (run 49895403173).
- Follow-up commit 42845f91a095c629ac0748de4ae23a0234e9feec widens the existing match lookup so API-Football fixture rows are considered even when their previous Brussels kickoff_date is different. A postponed/rescheduled fixture with the same stable API fixture ID therefore updates its original row rather than creating a duplicate and splitting history/locked odds. It also updates README and the European scan checkpoint.
- Latest main CI run 49895636725: SUCCESS. Latest Cloudflare deployment run 49895636305: SUCCESS, including verification of all four production D1 databases, each 7/7 migrations, no missing tables.
- Live production /api/d1/health: ok=true, auth_crypto_ready=true, api_football_key_configured=true, schema ready, all four databases ready 7/7 migrations, no missing tables. The API key remains in browser localStorage and is not sent to Moneyball/D1. Health reports api_football_transport=direct only for Worker fallback; the actual scan initiated in Android browser reports browser.
- No D1 migrations, destructive data changes, paid services or new infrastructure were introduced. D1 still reports production_cutover=false and user_data_migrated=false.
- Production acceptance is still pending: the user has not yet run the new full-European scan after this release. The previous same-day scan was legacy FootyNomad, so after reloading the authenticated /mecze page with the already-saved local key, the version gate now triggers one new full API-Football scan for the Brussels day. Verify api_football_fixture_source=API-Football, api_football_transport=browser, eligible fixture count, odds pages, exact ID matches, Belgian bookmaker coverage and fresh quotes. Do not claim bookmaker end-to-end success until fresh confirmed quotes are actually imported.


## 2026-12-16 — PR #115: fixture coverage and coupon display

- PR #115: https://github.com/damianwalus3-jpg/moneyball-global/pull/115 — merged as `0e775a9e9ffb56bde06ca702d8e954139cd3a2f9`.
- Why the user saw only 4 matches: API-Football already identifies a competition's format via `league.type`, but the app also required a hand-maintained keyword in the local competition name. That second allowlist could reject legitimate lower-tier senior men's leagues with less familiar/local names. The new API-specific gate accepts `league.type=League` within the established geographic UN M49 Europe country set, while keeping explicit exclusions for cups, international/friendly competitions, women's, youth, reserve/B teams and non-European countries. The stricter name-based helper remains for non-API sources; OpenMatchday tiers remain separately constrained.
- The scan report now separates raw provider fixture count (`api_football_fixtures_total`), the number that pass the European league filter (`api_football_fixtures_eligible`), and the derived excluded count. This is the diagnostic needed to determine whether a future low fixture count comes from the API response or from our filter. Do not promise a specific match count without a real scan.
- Coupon preview and history now render each event separately, with match, selected outcome, model probability, leg odds, and a locked-price/bookmaker label when recorded. Summary shows €5 stake, combined odds and gross return; net profit is shown when calculable.
- Coupon display uses immutable stored coupon odds/return first. If those are unavailable it derives totals only from a complete set of real leg prices. Missing prices remain unavailable (`—`) and are not represented as artificial `0.00` values. Historical zero stake remains as stored and is not rewritten.
- Added `src/lib/coupon-display.ts` and regression tests for missing prices, full three-leg calculations, stored immutable odds and incomplete legs.
- PR #115 exact-head CI run `49901116742`: SUCCESS. Vitest: 203/203 tests across 30/30 files. Deno geographic/all-tier scope and Edge Function checks, TypeScript, build and Wrangler dry-run all passed.
- Post-merge main CI run `49901346354`: SUCCESS. Vitest 203/203, 30/30 files; Deno tests/checks, TypeScript, build and Wrangler dry-run all passed.
- Post-merge Cloudflare deployment run `49901346405`: SUCCESS. Worker version `e9f97cac-1a8c-41ae-8764-d806c74c8215` is live at https://moneyball-global.damianwalus3.workers.dev. Health returned `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`; all four D1 databases were ready with 7/7 migrations and no missing tables.
- The unrelated Vercel free-deployment-cap failure is not a production failure; the product deploys on Cloudflare. Do not use Vercel as a production target.
- Remaining operational proof: the user still needs one fresh manual scan from Android `/mecze` after reloading the newly deployed app. The report should show raw API fixtures, accepted Europe fixtures, excluded fixtures, odds page coverage, exact fixture-ID matches, Belgian bookmaker coverage and fresh quotes. Do not ask for the API key in chat. The saved browser-local key remains on the device. If a scan cooldown is active, wait for the cooldown rather than repeatedly consuming API quota.
- Production commit: `0e775a9e9ffb56bde06ca702d8e954139cd3a2f9`; Worker version: `e9f97cac-1a8c-41ae-8764-d806c74c8215`.

## D1 scan resource-window overload recovery — 2026-12-20

- Android /mecze showed D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window at 22:03 Brussels, with the local odds cursor at 34/49. Cloudflare identifies this exact error as CPU/memory resource-window rate limiting; the error did not include a per-query trace, so the repair addresses several observed hot paths rather than attributing it to one unproven statement.
- PR #374 merged to main as 7e2305184c96979abe2c3337cad8ffc06fc2ac21. It adds paced D1 batch writes, avoids repeated unchanged fixture updates, makes fixture mirroring conditional, uses indexed UNION branches for current match lookup, improves history and fresh-quote reads, and adds migration 0017_d1_scan_resource_indexes.sql.
- MAIN/MEGA/JACKPOT generation gates remain unchanged. No probability/EV/AKO/odds-freshness rules were weakened. No data rows were removed; migration 0017 creates indexes only.
- PR CI run 50680652262 SUCCESS. Main CI run 50680809374 SUCCESS. Cloudflare deploy run 50680809370 SUCCESS. Worker version after PR #374: abf8abbc-3af1-4bab-a7c8-a4b1589c2772; post-PR #375 main CI 50681126177 and deploy 50681126195 also SUCCESS, latest Worker version c5c87cf7-8e21-406a-8703-a80438957cdf.
- Production deploy smoke checks passed. All four D1 databases were ready with 17/17 migrations and no missing tables. Production archive EXPLAIN confirmed country and fixture composite-index use; candidate smoke returned 1,046 rows. Live /api/d1/health returned ok=true, schema_ready=true, four databases 17/17, no missing tables. /login loaded.
- D1 rescue workflow had one expected race failure: it checked the old Worker while the deploy was still pending and old health code reported 16/16. Direct migration application succeeded; the production deploy later confirmed 17/17. PR #375 merged as 945520fa9e5d3a6e508938986c0fabb96700c453; rescue diagnostics are now manual-only and share the production deploy concurrency group. PR #375 CI run 50680987822 SUCCESS; post-merge main CI 50681126177 and post-merge deploy 50681126195 SUCCESS, all four databases remained 17/17.
- Remaining acceptance: authenticated Android scan has not yet been executed. Preserve browser data and the device-local API-Football key. Reload /mecze, press Kontynuuj pobieranie kursów once, then inspect the resulting page counter and scan result. Do not claim overload permanently resolved until this succeeds.
- Separate limitations: automatic results sync remained partial and Highlightly was blocked due provider/cooldown/page-budget issues; unrelated to the manual scan overload repair. production_cutover=false remains; no overall Supabase-to-D1 cutover is claimed. No prediction hit-rate/profitability improvement is claimed.
- Full details: docs/checkpoints/CP_D1_SCAN_RESOURCE_BUDGET_2026-12-20.md.


## D1 scan overload — latest production confirmation (2026-12-21 14:03 Europe/Brussels)

- Main includes PR #374 (paced/indexed D1 scan fix) and PR #375 (manual-only serialized D1 rescue diagnostics).
- Latest main commit checked: `4c73fad5ff6cee05920b1558e82bc4e8e3ade6db`; latest main CI `50796758530` SUCCESS; latest Cloudflare deploy `50796758489` SUCCESS.
- Current Worker version: `baf1b985-d995-43df-8375-4669131e4819`.
- Fresh production health: `ok=true`, `auth_crypto_ready=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds each ready at 17/17 migrations, no missing tables.
- This confirms deployed code and schema readiness, not a successful authenticated `/mecze` odds-page continuation. The last observed browser cursor is still 34/49 until the user supplies a post-release scan result.
- Latest automatic results-sync sample was partial because API-Football was paused by shared cooldown-state unavailability and other public sources had 429 / competition-mapping issues. A separate Highlightly run succeeded and saved one verified result. Keep these operational provider issues separate from the D1 write/query overload repair.
- `production_cutover=false` remains. Health also reports durable core/predictions migration markers complete and `user_data_migrated=true`; this does not change the cutover gate.
- No hit-rate or profitability improvement is claimed from the D1 performance work.


## API-Football fixture-specific odds fallback — production release (2026-12-21)

- PR #388 merged: https://github.com/damianwalus3-jpg/moneyball-global/pull/388; main commit da7b5e8f81b317fbf578dff3fbcd6d469464ae1f.
- Implementation: after completing the regular all-bookmaker /odds?date pagination, the phone browser probes up to five eligible future fixtures through /odds?fixture={id}, only where the league catalogue explicitly says odds coverage is available and no fresh odds exist. Per-fixture attempts have a three-hour local cooldown; one per-minute request and five daily requests are kept in reserve; no probing occurs while date pagination is partial.
- Provider update freshness remains six hours. Responses with older timestamps, unsupported markets, missing bookmaker names, suspended or non-prematch quotes remain ineligible. No MAIN/MEGA/JACKPOT thresholds changed.
- PR CI #50810777254 SUCCESS; main CI #50811169391 SUCCESS; Cloudflare deploy #50811169272 SUCCESS.
- Current production Worker: 393fb220-ec99-4727-a4d5-547ec87cf2f6.
- Live health: ok=true, auth_crypto_ready=true, schema_ready=true; all four D1 DBs ready 17/17, no missing tables. API-Football key configured, OddsPapi secret absent, production_cutover=false.
- User's 14:12 Android scan completed 9/9 date pages without D1 overload. It returned 36 odds events; only two matched current fixtures, one was live/finished and the other stale >6h, so zero new quotes were accepted. This confirms D1 runtime acceptance but not bookmaker-price availability.
- Remaining: one authenticated Android scan after PR #388 to confirm whether fixture-specific probes return fresh bookmaker rows. No claim is made that it has returned new prices yet.


## 2026-12-21 — pełny przebieg dziennej analizy meczów (single-pass)

- PR #390 scalony do `main` jako `31cfc64d763c873b7370f3a5482174749f6c1328`.
- Zmieniono limit stron kursów na jedno uruchomienie z 5 do istniejącego bezpiecznego maksimum 100. Skan wykonuje strony sekwencyjnie; nadal ogranicza liczbę wywołań do potwierdzonego limitu dziennego i minutowego API-Football oraz zachowuje odstęp 220 ms.
- Gdy limit jest niewystarczający albo wystąpi błąd dostawcy/połączenia, pozostaje kursor ostatniej poprawnie pobranej strony. Skan i generator kuponów nie mogą wtedy udawać kompletności.
- Backendowy procesor nadal analizuje wszystkie kanoniczne mecze z wystarczającą historią w jednym przebiegu, używając danych zweryfikowanych i archiwum europejskiego. Brak danych, historii lub świeżego kursu nie jest uzupełniany wartościami sztucznymi.
- Test regresyjny sprawdza pobranie wszystkich 7 stron przy wystarczającym limicie w jednym uruchomieniu, kolejność stron i usunięcie kursora po zakończeniu. Zachowano test limitowanego przebiegu i bezpiecznego wznowienia.
- PR CI #50812672773 i post-merge Moneyball CI #50813024725: SUCCESS. Pełny pakiet: 742 testy w 78 plikach, Deno checks, TypeScript, build, Cron handler i Wrangler dry-run.
- Cloudflare deploy #50813024712: SUCCESS. Worker version `d49f590f-acbd-45e0-99cf-163eeb6ef8e7` live at https://moneyball-global.damianwalus3.workers.dev.
- Produkcyjne health: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, klucz API-Football skonfigurowany. Cztery bazy D1: main, predictions_a, predictions_b, odds — każda 17/17 migracji, brak brakujących tabel. Pipeline potwierdził też brak migracji do zastosowania.
- `production_cutover=false` pozostaje bez zmian; ten release nie kończy cutoveru Supabase i nie potwierdza pełnego uwierzytelnionego E2E na Androidzie.
- Nadal wymagany jest jeden skan Android /mecze po wdrożeniu, z zachowaniem lokalnego klucza i kursora. Należy potwierdzić liczbę stron, kompletność historii, dostępność świeżych kursów i wynik automatycznej generacji. Nie wykonano skanu użytkownika ani dodatkowego płatnego wywołania API w ramach tego wdrożenia.
- Nie zmieniono modelu Poissona, kalibracji, progów P/EV, świeżości kursów, zasad bukmacherów, struktur kuponów MAIN/MEGA/JACKPOT/TADZIA, stawek, bankrolla ani istniejących zapisów.
- Nie deklaruje się wzrostu skuteczności kuponów — potrzebna jest późniejsza walidacja na rozliczonych kuponach.



## 2026-12-21 — complete single-pass scan + detailed match cards deployed

- **Single-pass scan:** PR #390 merged to main as `31cfc64d763c873b7370f3a5482174749f6c1328`. Replaced the artificial five-page odds limit with the existing hard ceiling of 100 pages per user-triggered scan. All available pages are now fetched sequentially in one invocation when confirmed API-Football per-minute/daily quota allows it; 220 ms pacing remains. Real provider limit/errors preserve the cursor and mark the scan partial; no false complete state.
- **Detailed analysis cards:** PR #391 merged to main as `b79faabceb21f8c0b0cd6a9e7b775c6cae53f668`. Each fixture card now presents a single home/away team-analysis panel with form over up to 10 previous matches, total/home/away history counts, average goals for/against, and an expandable list of the exact last five results with date, opponent, venue and team-perspective score. xG is shown only when the saved historic row contains valid xG; missing xG remains n/d. The summary appears once per match card rather than repeating for each market.
- The recent-five display reads the existing pre-kickoff `home_form.last5` / `away_form.last5` snapshot. It makes no new provider calls and does not change model calculations or input history. Invalid or incomplete rows are omitted; W/D/L is derived from the verified score.
- PR #391 CI #50814141812: SUCCESS; **745 tests across 79 files**; Deno checks, TypeScript, build, generated scheduled-handler validation and Wrangler Worker dry-run all passed.
- Post-merge main CI #50814385918: SUCCESS. Cloudflare production deploy #50814386198: SUCCESS. Live Worker version: `9b17be29-760b-4686-adb2-b939ef2de054` at https://moneyball-global.damianwalus3.workers.dev.
- Production health: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, API-Football key configured. All four D1 databases (main, predictions_a, predictions_b, odds) ready at 17/17 migrations with no missing tables. The release needed no new D1 migrations.
- The first post-release authenticated Android `/mecze` scan remains required to validate the actual daily response, final odds page count, complete history status, fresh bookmaker quotes and generated coupon report. The API key remains on the user's device; this deployment did not trigger a user scan or additional paid API calls.
- `production_cutover=false` remains. Supabase is still preserved as rollback; this release does not claim decommission/cutover.
- No changes to Poisson parameters, model probabilities, market calibration, P/EV thresholds, odds freshness, bookmaker locking, coupon structures, stakes, bankroll or historical records. No hit-rate or profitability improvement is claimed until future coupons settle and are measured.

## Result provider fallback — football-data.org
- Added an optional free-tier football-data.org final-result feed (12 competitions, delayed scores, 10 calls/minute).
- It is used only as an independent confirmation source and never settles a match by itself.
- Configure the Cloudflare Worker production secret `FOOTBALL_DATA_ORG_TOKEN`; setup instructions: `docs/FOOTBALL_DATA_ORG_FREE_RESULT_FALLBACK.md`.
- The integration does not replace API-Football fixture/odds data and does not change the dual-source agreement rule.

## MONEYBALL GLOBAL — G3/G4/G6 live status — 2026-12-25

Last independently checked against production Cloudflare Worker health and GitHub Actions on 2026-12-25.

### Verified deployments
- PR #606 merged: field-specific, secret-safe OddsPapi quota diagnostics. Production G3 now reports `ODDSPAPI_REQUEST_COUNT_EXCEEDS_LIMIT`; this is the provider's account usage state, not a local code exception.
- PR #605 merged: production aggregate-only G6 settlement and bankroll-integrity audit, scheduled every 30 minutes.
- Both main-branch CI and Cloudflare Worker deployment succeeded after the merges.
- All four production D1 databases were ready with 27/27 migrations at the last production health read.

### Gate state — do not overstate
- **G3: BLOCKED.** The active OddsPapi account has `request_count > request_limit`. The app stops before calling billable `/markets`, `/tournaments`, `/fixtures` or `/historical-odds` endpoints. The `/account` endpoint is documented as not consuming request quota. Wait for the provider's quota renewal or use an independently licensed archive; do not bypass their limit. History plan remains uninitialized: zero targets, zero historical fixtures queried, zero quotes saved.
- **G4: PASS for the point-in-time audit, with partial coverage.** Latest inspected production G4 artifact reported 12 scheduled GLOBAL matches, 4 matches with fresh odds, and 25 complete 1/X/2 triplets. The remaining 8 scheduled matches did not have complete fresh triplets and must not be used as if quoted.
- **G6: BLOCKED_NO_GLOBAL_COUPON.** Production aggregate audit runs successfully and returns 18 aggregate counters. No official GLOBAL coupon or settlement exists; all finance-mismatch counters are zero, but zero activity is not a successful settlement test.
- `GLOBAL_COUPON_GENERATION_ENABLED` stays disabled until G3, G4 and G6 independently pass. Do not write synthetic coupons, import public fair prices as bookmaker odds, lower thresholds or create artificial settlement rows.

### Public source assessment
- TipsAudit's public data is CC-BY-4.0 and includes Pinnacle 1X2 prices, closing prices, other bookmaker best prices and 1X2 outcomes; it can support a separate attributed research benchmark. It is not a blanket replacement for complete Belgian live bookmaker odds. Only data with a verifiable pre-kickoff snapshot and unambiguous exact fixture mapping may be considered for historical market comparison; late-filled prices and fair probabilities are not bookmaker quotes.
- No current no-key source has been verified that supplies a complete, reliable Belgian bookmaker market board for every eligible GLOBAL match. Keep missing markets missing; do not fabricate.

### Operational changes
- Added a scheduled, read-only G3 audit every 30 minutes at :15/:45, after the normal :00/:30 result-sync and bounded OddsPapi G3 importer slots. This makes owner-history sample and market-quote coverage visible without consuming the provider quota.
- Next work: inspect the G3 report artifact; only add an independent public benchmark path if snapshot timestamps, source licence, fixture identity and raw Pinnacle prices are all validated separately from authenticated owner data.



## 2026-12-25 — 5Dollar Community 12-month G3 recovery in progress

- Current branch: `fix/global-fivedollar-12m-opening-auto-bootstrap-20261225`.
- The 5Dollar Community plan offers a rolling 12-month results/odds window and 300 requests/hour capped at 20/minute. Existing discovery already queries 364 days. Its normal fixture-odds endpoint exposes an un-timestamped `closing` field, while tick-by-tick `/odds/history` is Ultra-only; the G3 integration now uses the documented completed-fixture closing path rather than relaxing the normal 14-day timestamp rule.
- Updated the importer to use documented Bet365 `closing` 1/X/2 prices for provider-confirmed finished fixtures through G3's existing source-verified closing path. It stores no fake price timestamp and records exact endpoint/country/status/bookmaker provenance. If closing is incomplete, only a timestamped opening within the existing 14-day G3 window is accepted. Ultra-only odds movement history is not used.
- Scheduled import can now initialize the user-requested owner plan only when the Community key and D1 bindings exist and exactly one active owner is present. It advances in paced, persisted batches and never writes predictions, coupons, wallet or settlement rows.
- Per-step odds batch is 9; sequential 3.2-second spacing keeps calls below the 20/minute limit. The schedule remains bounded and the owner import is resumable.
- This branch is not yet deployed. The last production FiveDollar plan was still `not_started`; the prior post-PR #630 G4 audit remained `PARTIAL_INSUFFICIENT_GLOBAL_FIXTURE_COVERAGE` (1 upcoming fixture, 77 fresh rows, 8 books, 7 complete triplets). G6 remains blocked by no official GLOBAL coupon and no settlement.
- `GLOBAL_COUPON_GENERATION_ENABLED=false` remains unchanged. Do not claim G3/G4/G6 pass until live post-deploy reports independently prove them.
- Full details: `docs/checkpoints/CP-GLOBAL-FIVEDOLLAR-12M-BOOTSTRAP-2026-12-25.md`.


## 2026-12-26 — Egypt removed from GLOBAL scope by explicit country policy

- User requested that Egypt and all Egyptian leagues be excluded from Moneyball GLOBAL. This is now an explicit country-level exclusion in the central non-EUROPA GLOBAL scope predicate: `countryKey === "egypt"`. The separate EUROPA geographic/UEFA scope helper is unchanged.
- Egyptian domestic leagues and cups are rejected in API-Football GLOBAL fixture mapping, GLOBAL senior-competition classification, owner G3 target eligibility, the 250-row paginated owner-history SQL reader, and the legacy owner-history query. Egypt cannot enter new GLOBAL scans or G3 validation/holdout samples.
- Removed Egypt's PropLine free-catalogue mapping and OpenFootball Egypt archive manifest entry. Other worldwide non-European leagues and sources remain enabled.
- Retired the 5Dollar Community Egypt G3 importer: its cron invocation was removed from the scheduled plugin, the importer/parser/scheduler implementation and tests were deleted, the UI card/handler/client API were removed, its old endpoint now returns HTTP 410 `GLOBAL_COUNTRY_EXCLUDED_BY_POLICY`, and `/api/d1/health` reports the source as `disabled_by_policy` without inspecting the old secret or owner import state.
- The generic manual CSV G3 importer remains available for supported non-Egypt GLOBAL sources; country/competition defaults are blank, and Egypt rows are rejected by the same GLOBAL eligibility predicate.
- Existing historical Egypt rows are retained in storage for audit/history integrity; they are not deleted. The SQL reader excludes Egypt from the GLOBAL model dataset, and the central eligibility gate provides a second layer of protection.
- No EUROPA route, European fixture filter, Europe odds selection, European coupon, wallet or settlement logic is changed. No GLOBAL coupon gate or probability/EV threshold is changed. G3/G4/G6 remain independently enforced.
- Implementation branch: `fix/global-exclude-egypt-disable-fivedollar-20261226`. This branch is not production until CI, merge and Cloudflare deploy succeed.


## 2026-12-26 — Free OddsPapi G3 discovery and history import correction (not yet deployed)

- Production pre-change state: OddsPapi free monthly discovery quota is exhausted and the scheduler is safely deferred to 2027-01-01T00:00:00Z. Production G3 remains blocked: only 2 exact target matches had verified 1X2 market triplets (validation 0 / 30; untouched holdout 2 / 30). G4 had a successful prior post-deploy audit (28 upcoming GLOBAL fixtures with complete fresh 1X2). G6 remains blocked (zero official GLOBAL coupons, zero dual-source verified coupon results, zero GLOBAL settlements in the audited period). `production_cutover=false`; do not change this until all gates pass.
- The 2026-12-26 G3 report fetched 2,922 owner history rows plus 780 shared archive rows and identified 1,757 eligible market targets. Largest target competitions include Libya Premier League (247), Ethiopia Premier League (125), Morocco Botola Pro (122), Thailand League 2 (120), Iran Persian Gulf Pro League (119), Mauritania Premier League (118), Syria Premier League (112), Morocco Botola 2 (111), Sudan Premier League (105), Thailand League 1 (100), Jamaica Premier League (96), Bahrain Premier League (88), Ghana Premier League (88), and Iran Azadegan League (78). Egypt stays excluded.
- Critical OddsPapi discovery bug fixed in branch `fix/global-free-g3-archive-discovery-20261226`: finished-fixture lookup no longer sends `hasOdds=true` or bookmaker filters; finished records are accepted by soccer `sportId=10` and settled `statusId=2`. OddsPapi's live `hasOdds` flag is not an archive-presence flag and can be false after the fixture settles.
- Historical 1X2 parser now uses the last `active=true` price per 1/X/2 outcome strictly before scheduled kickoff and within 14 days. It does not use a post-kickoff price, inactive/suspended row, or fabricate an observation timestamp.
- Importer retains every bookmaker allowed by the confirmed free account, ranks global brands ahead of Belgian-only names, splits bookmakers into groups of three per `/historical-odds` request, persists the bookmaker sub-batch cursor, and caps each worker step at 18 historical calls. The provider's minimum 3-second interval is respected with a 4.6-second delay; the child cursor resumes safely on the next step.
- Nested OddsPapi `RATE_LIMITED` responses now decode the documented `retryMs` field and retry transient throttles with a safety margin. Monthly `REQUEST_LIMIT_EXCEEDED` is never treated as transient and does not trigger a retry storm.
- Free request budget protection corrected: `/fixtures`, `/markets`, and `/tournaments` use the monthly free quota; `/account` and `/historical-odds` do not. Discovery is now at most one tournament per four-hour slot, which caps fixture-list lookups at 186 per 31-day month plus the two initialization catalogue calls, leaving reserve below the free 250/month plan. The scheduled job's 30-minute slots safely defer without making provider requests between four-hour discovery windows.
- UI shows the next allowed discovery time, history request count, bookmaker sub-batch progress, and keeps each manual button tap to one bounded step while the Worker Cron resumes the saved cursor.
- Footiqo manual CSV is not a complete free solution for the target competitions: its current public free directory lists Brazil Serie B, Chile, Ecuador, Peru, China, Japan, Mexico and a single Africa listing (Egypt, excluded), but not the largest current G3 target leagues Libya/Ethiopia/Morocco/Thailand/Iran/Mauritania. Manual CSV is permitted by Footiqo; automated scraping/downloads are prohibited. Do not mark unrelated imported matches as G3 evidence.
- Branch changes are only committed to `fix/global-free-g3-archive-discovery-20261226`; no PR/CI/merge/Cloudflare deploy is yet confirmed. Production remains unchanged until exact-head CI succeeds and PR is merged/deployed. EUROPA routes and filters are not touched. Coupon generation remains gated; no thresholds or settlement requirements are weakened.

## 2026-12-28 — EUROPA API-Football unsupported-market odds retry

- The 2026-12-28 Android screenshot showed that fresh quote recovery was functioning: a D1 evidence refresh found 41 predictions with a new fresh quote. The remaining no-coupon result was explained by the supply and policy gates at 17:14 Brussels: only 3/50 discovered fixtures were still pre-match, only 1 of those had 10/10 verified team history plus 55% model coverage, and the sole usable MAIN candidate's price was below 1.40. MEGA/JACKPOT/TADZIA did not have the required distinct qualified fixture supply. No probability, EV, odds-floor or coupon-shape threshold was lowered.
- PR #721 merged to `main` as `5945a063079364bbf4f83c9a373548918de897cb`; it fixes the EUROPA device API-Football fallback so fresh snapshots containing only unsupported markets no longer suppress the targeted `/odds?fixture={id}` retry. GLOBAL probing behavior is unchanged.
- Post-merge CI #4266 succeeded. The Worker deployment step for PR #721 succeeded; the overall deploy workflow at that time failed only in a separate ephemeral login smoke test because PBKDF2 requested 120,000 iterations while the Cloudflare runtime supports at most 100,000.
- PR #722 then corrected the PBKDF2 iteration ceiling. Main CI #4268 and Cloudflare deploy #1957 both completed successfully. Production health confirmed `ok=true`, `auth_crypto_ready=true`, and all four D1 databases ready at 31/31 migrations with no missing tables.
- Current additional work: `fix/europe-active-scan-refresh-3h-20261228` adds a 3-hour refresh cadence for EUROPA while the authenticated Matches page is open. It preserves one initial full scan per day, retries a stuck scan only after its 10-minute lease, respects current API-Football cursor/quota guards, and uses the nested EUROPA scan timestamp even when GLOBAL is the latest overall scan. The separate optional team-history continuation remains on its 15-minute cadence.
- The active-page cadence does not run with the browser closed and cannot restore matches that have already kicked off. It only helps subsequent scans see a more current fixture/odds supply. It never forces a coupon or weakens fresh-quote, history, probability, EV, MAIN 1.40, Jackpot 80%, distinct-match or €5 virtual-stake rules.
- CI, merge and Cloudflare deployment for the active-page cadence branch are pending. Authenticated Android verification of an actual 3-hour refresh and coupon D1 read-back remains required before claiming that the user-visible workflow is fully resolved.
- Detailed earlier checkpoint: `docs/checkpoints/CP-EUROPA-SUPPORTED-MARKET-ODDS-REPROBE-2026-12-28.md`.


## MONEYBALL GLOBAL — readiness D1 repair and fresh-EV ranking — 2026-12-29

- PR #739 merged as `4e65f3e0f2fb08b03329463ceef4038aaab865e9`. Main CI passed 36/36; Cloudflare deployment passed 29/29. The owner G3 read-only audit and TipsAudit source audit each ran successfully, but their workflow success is not a G3 business PASS.
- G3 now reads readiness successfully with safe stage-specific errors and lower D1 resource pressure (owner quote queries in batches of 5 with 200 ms delay; archive lookup bounded to the continuous date span of all eligible G3 targets plus the existing ±4h match-linking boundary).
- GLOBAL candidates are now ordered by calibrated expected value from the exact fresh bookmaker quote, not probability alone. No synthetic market consensus/haircut is introduced for GLOBAL. P>65%, EV>=+3%, fresh exact quote and all existing server gates remain unchanged.
- Latest G3 artifact `moneyball-global-owner-g3-readonly-report-52425680910`: 1,757 eligible targets; 381 exact owner quote rows on 13 target matches; 87 complete bookmaker triplets. All 13 quoted matches are in the untouched holdout; validation sample is 0, holdout sample 13. G3 gate remains `BLOCKED_MARKET_COMPARISON_UNAVAILABLE` against existing minimum 30 validation / 30 untouched holdout.
- G4 last verified PASS: 9 scheduled GLOBAL fixtures with 455 complete 1X2 triplets. Re-run after new historical source import and for current fresh fixtures.
- G6 remains blocked pending an official GLOBAL coupon, a genuine result independently confirmed by two sources and real settlement/finance-integrity evidence. No synthetic coupon/result/settlement has been written. The guarded one-time €5 G6 bootstrap remains unavailable until G3 and G4 independently pass.
- TipsAudit audit: 9,663 rows / 9,594 valid, zero exact fixture candidates against current G3 targets. No import authorized.
- Historical-source research is recorded in `docs/checkpoints/CP-GLOBAL-G3-READINESS-EV-RANKING-2026-12-29.md`. Candidates include Football Charts (98-league archive through 2025-26, ends June 2026), Olivier Sports Data (90 competitions through 2026-11-30, single-commercial-user licence; named Asia/Africa overlap includes Morocco Botola Pro) and Goalserve (large coverage and 14-day trial, but historical-odds lookback and target competition availability require confirmation). No purchase or vendor contact was made.
- Ordinary GLOBAL coupon writing stays disabled. Do not lower samples or thresholds, use non-matching fixtures or post-kickoff prices, invent market prices, or create artificial G6 records.

 
### GLOBAL historical-odds source candidate — Goalserve coverage verified, historical replay still unverified (2026-12-29)

- Official Goalserve coverage matrix marks Odds available for current high-volume G3 target competitions: Libya PL, Ethiopia PL, Morocco GNF1/GNF2, Thailand Thai Division1/Premier, Iran Azadegan/Persian Gulf, Syria PL, Sudan PL, Jamaica PL, Bahrain PL, Ghana PL, Bangladesh B League and South Africa PSL/cups. Mauritania PL and the exact Hong Kong U22 target are not confirmed.
- Goalserve's Soccer Pregame Odds description confirms historical open/close odds and named bookmakers. Its official XML sample shows exact match IDs, dates, an odds timestamp, and separate 1/X/2 prices across named bookmakers including Pinnacle and Bwin. This validates the feed shape for an importer, not the available historical lookback or replay endpoint.
- Trial duration is inconsistent across Goalserve public pages: 14 days on the Football Odds description versus 30 days full access on the homepage FAQ. The Soccer Pregame Odds page lists $250/month, $1,000/6 months, $1,500/12 months. No trial account or paid plan has been opened.
- Next: request a trial/technical confirmation for a read-only 60-match sample (30 validation + 30 untouched holdout) asking for the odds endpoint, 2024–2026 historical lookback, per-bookmaker timestamped 1/X/2 open/close prices, coverage of the exact high-volume G3 leagues and commercial/app use permission. Do not implement an undocumented historical endpoint or import current prices as history.
- Detailed source assessment and public reference URLs are recorded in `docs/checkpoints/CP-GLOBAL-G3-READINESS-EV-RANKING-2026-12-29.md`.

- Goalserve follow-up: public sample XML is dated 2019 and shows fixture/bookmaker IDs, odds timestamps and distinct 1/X/2 values, but the public API reference only documents the live/in-play request URL placeholder; historical prematch endpoint, date parameters and retention are not public. Trial terms conflict (14 days in odds product description vs 30 days in homepage FAQ). These must be clarified before integration.


## EUROPA — neutral latest-bookmaker selection follow-up (2027-01-01)

- Branch `fix/europa-latest-bookmaker-quote-20270101` carries a cross-path correction: the newest confirmed quote is selected across all named bookmakers by provider poll time, capture time, price timestamp and a neutral deterministic tie-break. EV and odds floors are checked only after selection; no older price is substituted to pass a gate.
- Covered paths: D1 EUROPA main scan and neutral cache fallback, coupon evidence refresh/retry, historical coupon assessment and writer, chronological backtest, and the scheduled European `moneyball-predict` function. Scan diagnostics and toast counts now report bookmaker names rather than Bwin/Belgian priority tiers.
- GLOBAL's separate locked-snapshot and selection behavior is retained. The immutable first-quote audit lock is preserved; the current decision quote remains separate. Thresholds, PAPER accounting and virtual-stake rules are unchanged.
- Regression tests cover older Bwin vs newer Unibet, failed EV on latest quote without stale fallback, incremental retry selection, and neutral timestamp ties.
- PR #905 merged to `main` as `ca05cb0af37819f1a73b307e5c44acba5b1748e2`. PR CI run `53205804449` SUCCESS: 1,864 tests, TypeScript, build, scheduled handler check and Wrangler dry-run all passed. Post-merge CI run `53206409075` SUCCESS. Cloudflare production deploy run `53206409002` SUCCESS; deployed Worker version `d8193265-b314-450b-89be-623d713b4a79`. GLOBAL production prematch G4 audit `53206409071` SUCCESS. No D1 migrations were needed. Vercel preview was rate-limited by the free daily deployment cap, but did not affect CI or Cloudflare deployment. Final authenticated Android same-day EUROPA scan remains to verify the exact selected bookmaker/time against the user's browser-local API-Football session. Do not recalculate whole-product completion percentage from this change.
- Detailed checkpoint: `docs/checkpoints/CP-EUROPA-LATEST-BOOKMAKER-FRESH-QUOTE-2027-01-01.md`.


## EUROPA — secure temporary ChatGPT report share (2027-01-01)

- PR #906 merged to `main` as `9088e48086bd55c2c6ce2273a697cd82c26751d3`.
- The authenticated `/mecze` EUROPA/Today page now has **Udostępnij raport ChatGPT**. On click, `POST /api/d1/assistant-share` creates a 15-minute, read-only bearer link and the UI copies it to the clipboard (prompt fallback on clipboard failure).
- The public read endpoint returns only the report schema `moneyball-europa-assistant-share-v1`; it reads a dedicated `assistant_share_v1:` record from existing `moneyball_import_state`. No new migration.
- Strict allowlist exports today's EUROPA matches, model decisions, and exact bookmaker quote evidence/timestamps. API-Football key/localStorage, Moneyball session cookie, user identity/email, coupons, coupon legs, bankroll, transactions and arbitrary D1 fields are excluded. Link create rate limit 5 per owner/10 minutes; expiry 15 minutes; read-only endpoint has no access to mutation routes.
- PR CI `53211334783`: SUCCESS; 158 test files passed; TypeScript, build, Cron handler validation and Wrangler dry-run passed. Post-merge CI `53211610161`: SUCCESS. Cloudflare deployment `53211610174`: SUCCESS; Worker version `6d2f5c14-6bf0-47ee-af83-846432f4162e`.
- Vercel preview daily free deployment cap remains irrelevant to the Cloudflare production target.
- Final acceptance requires the user to click the button while signed in on Android and paste the 15-minute link into this chat. External synthetic URL probing from this environment could not resolve the Workers hostname, so no successful public-link read or user-issued share is claimed. Do not request the API key or session cookie. No whole-product completion percentage is recalculated.
- Detailed checkpoint: `docs/checkpoints/CP-EUROPA-SECURE-CHATGPT-SHARE-2027-01-01.md`.
