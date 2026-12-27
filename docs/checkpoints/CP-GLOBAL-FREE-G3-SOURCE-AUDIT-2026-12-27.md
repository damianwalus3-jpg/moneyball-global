# GLOBAL G3 — free alternative source audit — 2026-12-27

## Decision
No second source has been verified that is simultaneously:
1. free for the full historical dataset/API access;
2. legally usable for automated import into the Moneyball application;
3. covered by the current GLOBAL target leagues and 2026 validation/untouched-holdout windows;
4. source-attributed at bookmaker/market/selection level with an actual pre-kickoff quote timestamp or an explicitly verified closing timestamp.

Do not import the rejected sources as G3 evidence. Do not fabricate timestamps, map approximate fixtures, lower G3's 30 + 30 triplet thresholds, or open the GLOBAL coupon generator.

## Production baseline checked
The read-only production G3 audit on 2026-12-27 (global-owner-g3-readonly-report.json, workflow run 52028461724) reports:
- 3,082 owner-history source rows;
- 1,757 eligible GLOBAL market targets;
- only 2 targets with attached 1X2 market evidence;
- 60 saved quote rows / 20 complete bookmaker triplets;
- market comparison: validation 0, untouched holdout 2;
- gate: BLOCKED_MARKET_COMPARISON_UNAVAILABLE.

Current target competition distribution is concentrated in:
- Libya Premier League 247;
- Ethiopia Premier League 125;
- Morocco Botola Pro 122 and Botola 2 111;
- Thailand League 2 120 and League 1 100;
- Iran Persian Gulf Pro League 119 and Azadegan League 78;
- Mauritania Premier League 118;
- Syria Premier League 112;
- Sudan Premier League 105;
- Jamaica Premier League 96;
- Bahrain Premier League 88;
- Ghana Premier League 88;
- Bangladesh Premier League 26;
- South Africa Premier Soccer League 26.
Hong Kong U22 targets are outside the approved senior men's scope and are not eligible.

## Candidate-by-candidate findings

### TipsAudit public track record — rejected for this cohort
- Source: https://github.com/tipsaudit/track-record-public
- Dataset license: CC-BY-4.0, attribution required.
- The CSV carries Pinnacle 1/X/2 prediction-time prices, record hashes, and the repository publishes immutable daily snapshots plus a SHA-256 manifest. The existing read-only verifier checks the snapshot hash, row hash, exact country/competition/ordered teams/kickoff identity, pre-kickoff logged flag and that the Pinnacle price was not filled after kickoff.
- Production audit run 51978914236 fetched 9,663 source rows (9,594 valid) and found 0 exact fixture candidates, 0 ordered team-pair matches, 0 validation candidates and 0 untouched-holdout candidates against the current 1,757 GLOBAL targets.
- It is a valid source, but it does not contain this project's current fixtures. No rows were imported.

### Asia & Africa Timestamped Odds (OlivierSportsData) — technically good, not free at required scale
- Source: https://huggingface.co/datasets/oliviersportsdata/Asia-Africa-Football-Timestamped-Odds-Pinnacle-Match-Stats
- Describes 17,689 matches in 7 Asia/Africa top flights through 2026-11-30, timestamped opening/closing 1X2 and additional markets from named bookmakers; the public Hugging Face viewer exposes only a 20-match sample.
- The dataset card declares single-commercial-user, not an open reusable data license. The full dataset is offered as a paid download.
- League coverage is narrow compared with the current targets (notably Morocco, Saudi Arabia, China, Japan and South Korea; most of Libya, Ethiopia, Iran, Thailand, Mauritania, Syria, Sudan, Jamaica, Bahrain and Ghana are not covered by this product).
- Even though its timestamp schema is technically suitable, the 20-row free sample cannot satisfy 30 validation plus 30 untouched-holdout triplets and its license does not authorize treating the full paid dataset as a free feed. No import was made.

### World Timestamped Odds (OlivierSportsData) — rejected for the same access reason
- Source: https://huggingface.co/datasets/oliviersportsdata/World-Football-Timestamped-Odds-Pinnacle-Match-Stats
- Describes 201,825 matches across 90 competitions and five continents, with time-stamped opening/closing prices from named bookmakers. The public sample contains 20 matches; full access is commercial and the dataset card says single-commercial-user.
- Broadest technical fit found, but it is not a free full dataset/API. Do not mirror or ingest paid content from the public sample page as though the full data were open.

### The Odds API historical endpoint — rejected (paid)
- Official docs: https://the-odds-api.com/liveapi/guides/v4/
- Historical endpoint returns time-addressed snapshots (10-minute intervals initially, later 5-minute intervals), but official documentation states historical odds is only available on paid usage plans.
- Not a free fallback.

### Football-Data.co.uk — rejected for Moneyball automation/product use
- Source: https://football-data.co.uk/data.php
- Provides free historical odds and results files, but its own notice restricts use to private individuals and explicitly excludes commercial/data-training products and automated bots/scrapers/AI. Its dataset is mainly European and does not cover the current GLOBAL target cohort adequately.
- Do not use it as an unattended production import.

### Bet-Done — rejected for automated import
- Source: https://bet-done.com
- Offers 1X2 opening/closing archive downloads for many competitions, including some non-European leagues, but terms restrict downloads to personal, non-commercial knowledge-base use and prohibit reselling and bulk automated downloading.
- Its inspected target-league files end in 2025, while the current GLOBAL validation/holdout cohort is predominantly 2026.
- Existing manual CSV import may remain a user-directed path only where the source URL/semantics are approved; do not build a crawler.

### Footiqo — insufficient target coverage
- Source: https://footiqo.com
- Provides historical 1X2 closing lines for some non-European leagues, but the inspected coverage is concentrated in Brazil, Chile, Ecuador, Peru, China and selected competitions; it does not cover most current GLOBAL targets (Libya, Ethiopia, Morocco Botola Pro, Thailand, Iran, Mauritania, Syria, Sudan, Jamaica, Bahrain and Ghana).
- Its page describes closing odds but does not expose a per-price UTC timestamp in the export evidence reviewed. It cannot deliver the required 30 + 30 exact fixtures for the present target cohort.

### OddStorm / OddsPortal / BetExplorer — rejected for automated collection
- These sites show historical/closing odds for several relevant leagues, including Libya, Syria, Morocco and Ethiopia.
- Their terms or site restrictions prohibit scraping, automated extraction or reuse of bulk database content without permission. Manual website display is not a lawful, dependable automated historical odds API.
- No scraper or bot was added.

### GitHub Football-Data-Analysis (akareen) — not valid G3 evidence
- Source: https://github.com/akareen/Football-Data-Analysis
- Repository states 1,285 leagues across 173 countries and over 1.3 million odds rows; it contains country files for several target leagues (Bahrain, Bangladesh, Ethiopia, Ghana, Iran, Jamaica, Libya, Mauritania, Morocco, South Africa, Sudan, Syria and Thailand), and repository code is MIT-licensed.
- The documented odds CSV columns contain match date/time, teams, scores and a single 1X2 price set, but the reviewed README does not define those odds as closing prices or include each quote's own observation timestamp/provenance. The repo-level MIT license does not establish a license for underlying third-party odds.
- It may help discover competition/match names; it must not be used as time-verified G3 price evidence until provenance and redistribution rights are independently documented.

## Current valid route
1. Keep PropLine for current live GLOBAL odds. It is not a historical archive and cannot complete G3.
2. Keep the existing OddsPapi historical importer as the automatic fallback for markets not covered by PropLine; it respects the configured account's monthly quota and resumes only when the free quota resets. Do not bypass the 250-request monthly plan limit.
3. After the provider's lawful quota reset, import only exact non-European GLOBAL targets and source price-change timestamps; continue in three-bookmaker batches and re-run the read-only owner G3 audit.
4. Only claim G3 PASS when the production report shows at least 30 complete, exact, pre-kickoff market triplets in validation and 30 in untouched holdout.
5. Keep G4 and G6 independent. G6 still needs a real official virtual GLOBAL coupon, independently verified final result sources and exactly-once wallet/return reconciliation.

## Engineering outcome
- Research-only checkpoint; no code path, bookmaker gate, quote timestamp, G3 threshold, EV threshold, coupon writer, bankroll, or EUROPA logic was changed by this source audit.
- No paid dataset was bought or copied.
- No rejected source was imported.
- G3 remains blocked until qualifying evidence exists. This is a deliberate fail-closed result, not a successful G3 validation.


## Repeat production verification
A second, fresh production audit completed at 2026-12-27T00:35:00Z (workflow run 52032259079; TipsAudit evidence workflow 52032259069) after this research was prepared:
- owner targets: 1,757;
- owner market quote rows: 60;
- valid quote rows: 60;
- complete bookmaker triplets: 20;
- G3 gate: BLOCKED_MARKET_COMPARISON_UNAVAILABLE;
- TipsAudit source rows: 9,663 (9,594 valid);
- exact fixture candidates: 0;
- verified validation candidates: 0;
- verified untouched-holdout candidates: 0;
- import authorized: false.
This repeat check confirms that the earlier TipsAudit zero-overlap result was not an old artifact.
