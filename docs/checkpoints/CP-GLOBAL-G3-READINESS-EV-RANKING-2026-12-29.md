# GLOBAL G3 readiness, EV selection and historical-odds source checkpoint — 2026-12-29

## Production release

- PR #739 merged to `main`: https://github.com/damianwalus3-jpg/moneyball-global/pull/739
- Main commit: `4e65f3e0f2fb08b03329463ceef4038aaab865e9`
- The PR CI for the final corrected head passed: 36/36 steps.
- Post-merge main CI run `52425680724`: SUCCESS, 36/36.
- Cloudflare deploy run `52425680793`: SUCCESS, 29/29.
- Read-only owner G3 audit run `52425680910`: SUCCESS, 9/9 (audit execution succeeded; G3 business gate remains blocked).
- TipsAudit source audit run `52425680800`: SUCCESS, 9/9 (zero exact fixture candidates).
- Production target: `https://moneyball-global.damianwalus3.workers.dev`.
- No change to the G3/G4/G6 eligibility thresholds, GLOBAL write guard, settlement rules or EUROPA module.

## What shipped in PR #739

1. **G3 D1 workload and stage diagnostics**
   - Owner-scoped G3 ODDS archive matching now bounds its team-first candidate query to the continuous date span covering all eligible G3 target kickoffs, with the existing +/-4 hour resolver buffer. It does not introduce a per-target prefilter. The final resolver still checks ordered teams, country, competition and exact target kickoff tolerance.
   - No ODDS archive lookup is issued when the G3 target set is empty.
   - Owner historical market quote reads use batches of five D1 statements with a 200ms pause between batches. SQL predicates, owner scope, same-provider/bookmaker 1X2 completeness and quote-time windows remain unchanged.
   - G3, G4, G6 aggregate and G6 bootstrap-lock reads now return safe stage-specific diagnostic codes. Raw SQL and owner-specific error text are not returned to the user.
2. **GLOBAL candidate ranking**
   - Candidate ordering in GLOBAL now uses calibrated model probability against the exact, fresh bookmaker price selected for that same match/market/selection (expected value), rather than sorting only by probability.
   - GLOBAL does not invent a market-implied probability or apply a no-vig disagreement haircut without a verified historical benchmark.
   - The UI includes a GLOBAL fresh-quote EV ranking panel.
3. **Regression tests**
   - D1 quote read batching, target-span archive bounds, no-target skip, stage diagnostic classification and fresh-quote EV ordering are covered.
   - Full CI passed at 36/36.

## Latest read-only G3 result — business gate remains BLOCKED

Artifact: `moneyball-global-owner-g3-readonly-report-52425680910` (created 2026-12-29 01:31:07 UTC).

- Eligible owner targets: 1,757.
- Source owner-history rows fetched: 3,116; shared archive history rows loaded: 2,565; no truncation.
- Owner quote rows read: 381, all prematch 1X2; 13 target matches had quotes.
- Complete bookmaker triplets: 87 across those 13 matches.
- Quote rows by provider: API-Football 381.
- Market-comparison split:
  - development targets with quotes: 0
  - validation targets with quotes: 0
  - untouched holdout targets with quotes: 13
  - validation sample: 0
  - holdout sample: 13
- Required comparison sample remains at least 30 validation and 30 untouched holdout matches.
- Gate: `BLOCKED_MARKET_COMPARISON_UNAVAILABLE`.
- Model-only shadow metrics are not a substitute for the missing market-implied validation/holdout comparison. Temperature-calibration shadow candidates were not applied to live scanning.
- G3 audit workflow success means the read-only audit ran successfully; it does not mean G3 passed.

### Target competition distribution (largest groups)

- Libya Premier League 247
- Ethiopia Premier League 125
- Morocco Botola Pro 122
- Thailand League 2 120
- Iran Persian Gulf Pro League 119
- Mauritania Premier League 118
- Syria Premier League 112
- Morocco Botola 2 111
- Sudan Sudani Premier League 105
- Thailand League 1 100
- Jamaica Premier League 96
- Bahrain Premier League 88
- Ghana Premier League 88
- Iran Azadegan League 78
- Smaller scopes include Hong Kong U22, Bangladesh, South Africa PSL and selected cups.

## G4 and G6

- Last separately verified G4 audit before PR #739: PASS, 9 scheduled GLOBAL fixtures with 455 complete 1X2 triplets. G4 must be re-audited after any new historical source import and for current fresh fixtures.
- G6 remains blocked until there is an official GLOBAL coupon, a real match result confirmed by two independent sources, and a real settlement/finance-integrity pass. No synthetic coupon, result, wallet entry or settlement was created.
- The one-time €5 G6 bootstrap MAIN path remains guarded behind independent G3 and G4 PASS. It is not authorized while G3 is blocked.
- `GLOBAL_COUPON_GENERATION_ENABLED` remains disabled.

## Historical-odds source research — 2026-12-29

### Public TipsAudit

- Licence: CC-BY-4.0, attribution required.
- The read-only audit found 9,663 source rows, 9,594 valid, but zero exact fixture candidates against the current G3 target list. No odds imported.

### Football Charts archive

- Advertises 98 leagues, 2020/21–2025/26, 153,032 of 157,603 in-scope matches priced (97.1%), 12,225,274 price rows, 26 of 29 bookmakers named and average 3.07 bookmakers/match; no Pinnacle. Includes opening and closing timestamps and eight markets.
- The archive ends June 2026; its separate 2026/27 edition is not in this file. This is a material limitation for late-2026 G3 holdout targets.
- Public coverage explicitly lists Botola Pro (Morocco), Thai League 1, Saudi leagues, Algeria Ligue 1 and several other competitions, but does not establish comprehensive coverage for Libya, Ethiopia, Thailand League 2, Iran, Mauritania, Syria, Sudan, Bahrain, Ghana and the other largest current targets.
- Price stated on the source page: €199 ex VAT for all 98 leagues, single-organisation licence; single-league downloads €29; custom extract from €150. The source distinguishes personal-use API plans (€19/month) from the commercial API plan (€39/month). Do not use a personal-use API key for a public/commercial app.
- Source coverage and licensing must be confirmed for the exact target fixtures and intended Moneyball use before import.

### Olivier Sports Data

- The World Football timestamped-odds product advertises 201,825 matches across 90 competitions, Aug 2016 through 30 Nov 2026, with 9,337,764 timestamped prices; selected books include Pinnacle, Bet365, Unibet, Betsson and Betfair.
- Its Asia/Africa subset contains seven named leagues: Algeria Ligue 1, China CSL, Japan J1, Morocco Botola Pro, Saudi Pro League, South Korea K League 1 and Tunisia Ligue 1. Of the largest current G3 target competitions, Morocco Botola Pro is the clearly named direct overlap; do not assume coverage of the other target leagues.
- Licence is single-commercial-user; use in models/predictions/products is allowed, but raw-data redistribution/resale is not.
- Public sample is only 20 rows; the provider advertises a tailored free sample of up to 25/30 target matches (check the current product wording) on request. A sample is not enough by itself to claim the required 30/30 split; it is a coverage check before a paid extract.
- No dataset purchase or external contact was made.

### Goalserve

- Advertises 400–500+ soccer leagues, 18–20+ bookmakers including Pinnacle and historical open/close odds, plus a free 14-day trial.
- Soccer Pregame Odds plan is listed at $250 for one month. The public page does not specify the historical-odds lookback period or confirm the exact current G3 target leagues in the trial.
- This is a candidate for an exact-fixture trial audit only after the trial's historical lookback and target competition coverage are confirmed in writing. No plan was purchased or account created.


### Goalserve — detailed official coverage verification (updated 2026-12-29)

Goalserve is now the primary vendor candidate for a no-cost historical-odds trial audit. The public coverage matrix is more relevant to the current G3 target distribution than the previously checked archive candidates.

- The coverage table columns are explicitly: Events, Livescores, Live Stats/Lineups, Results/Schedules, Odds, Profiles. The icon in the Odds column is the check icon (positive marker); this matters because some leagues have scores/results but no Odds feed.
- Odds are explicitly marked available in the matrix for: Libya Premier League; Ethiopia Premier League; Morocco GNF 1 and GNF 2 (Botola-equivalent tiers); Thailand Thai Division 1 and Thai Premier League; Iran Azadegan League and Persian Gulf Cup; Syria Premier League; Sudan Premier League; Jamaica Premier League; Bahrain Premier League; Ghana Premier League; Bangladesh B League; South Africa PSL and cups. These names map strongly to the largest G3 target scopes, though they still require canonical competition and exact fixture-ID matching.
- Mauritania Premier League is not present in the published coverage matrix. Hong Kong U22 is also not confirmed (Goalserve lists other Hong Kong divisions/cups, not this exact competition). Do not count those target rows as covered without vendor confirmation.
- Official odds description says 20+ bookmakers, >50 markets and 300+ leagues, XML/JSON, 30-second feed refresh, and historical odds with opening/closing odds. Its sample feed shows a fixture ID, teams, match date, an 'odds ts' timestamp and separate 1/X/2 prices for named books including 10Bet, 188Bet, Betfair, Bwin, Pinnacle and Unibet. This is enough to design a fixture-level parser, not enough to prove the historical replay depth or endpoint semantics for old matches.
- Critical unresolved detail: Goalserve's football odds description says a free 14-day trial; the main website FAQ says 30 days with full access. Treat the trial duration and inclusion of the historical-odds endpoint as unconfirmed until Goalserve answers specifically for the Soccer Pregame Odds package.
- Current published Soccer Pregame Odds price: USD 250 for one month, USD 1,000 for six months and USD 1,500 for twelve months. No plan, trial account or purchase was created.
- Public pages: https://www.goalserve.com/en/sport-data-feeds/football-api/description ; https://www.goalserve.com/en/sport-data-feeds/football-api/coverage ; https://www.goalserve.com/en/sport-data-feeds/soccer-api/sample/10 ; https://www.goalserve.com/en/contact-us .

**Trial acceptance test requested before any integration:** provide Goalserve a 60-match sample list (30 chronological validation + 30 untouched holdout), with the target match IDs/competition/country/kickoff. Require one exact same-bookmaker pre-kickoff 1/X/2 triplet per target where available, timestamp semantics for opening and closing odds, historical lookback covering the required match dates, and written confirmation that the app's intended use is licensed. Run a read-only exact-fixture audit first; import only after source, timestamp, bookmaker, competition and match identity pass. Do not treat the mere presence of current-odds league coverage as proof of historical G3 coverage.


### Goalserve technical-reference review (late 2026-12-29)

- The public sample feed is a 2019 football match XML example. It includes canonical event ID, local/visitor team IDs and names, match date/time, a numeric odds timestamp (for example bookmaker-level `ts`) and a Match Winner market with separate Home/Draw/Away values per named bookmaker, including Bet365, Bwin, Betfair, Pinnacle and Unibet. This confirms a workable parsing structure but it is a sample response, not a proof of historical endpoint access for 2024–2026 matches.
- The public Goalserve API reference at https://documentation.goalserve.com/ is a reference for the in-play REST module and uses an account-specific `{REQUEST_URL_FROM_ADMIN}` placeholder. It describes current feed fields such as event update timestamps and current event odds; it does not publicly document the historical pregame odds request URL, date parameters, retention depth or open/close semantics. Support must provide these details for the trial account.
- The football odds sales page states historical odds with open/close values and a 14-day trial; the main website FAQ separately advertises 30 days full access. Request confirmation that the free trial includes historical odds, not only live odds, and confirm the exact duration for the Soccer Pregame Odds plan.
- Do not use the 2019 sample timestamp as a historical price for any G3 target unless the sample is explicitly linked to the exact target fixture and returned by an approved historical endpoint. Do not invent a URL, query parameter or archive date range.

## Next safe steps

1. Obtain a licensed source with exact coverage for both the chronological validation and untouched holdout target IDs (preferably through 2026-11-30), with per-bookmaker 1X2 opening/closing timestamps.
2. First run a read-only exact-fixture sample audit. Require exact ordered home/away identity, country and competition, pre-kickoff quote time, identifiable bookmaker, complete 1/X/2 triplet, provider/source attribution and immutable file/hash provenance.
3. Only import accepted rows. Do not use market averages, best-price composites, post-kickoff data, estimated odds or non-matching fixtures as bookmaker quotes.
4. Re-run G3 and require >=30 validation and >=30 untouched holdout, with model-versus-market metrics meeting existing policies.
5. Re-run G4 against fresh current GLOBAL fixtures.
6. Only after independent G3+G4 PASS may the guarded one-time €5 bootstrap be considered; G6 then needs an actual dual-source result and genuine settlement.
7. Until then keep GLOBAL ordinary coupon writing blocked. No lower thresholds, no synthetic market prices, no fake G6 rows.
