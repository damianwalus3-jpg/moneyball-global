# EUROPA history source audit and archive backfill — 2026-12-30

## Goal

Increase the proportion of upcoming European senior men's fixtures for which both teams have at least ten distinct, verified, pre-kickoff results available to the model. The live 10/10 team-history gate, model-coverage gate and probability/calibration gates remain unchanged.

A universal 10/10 guarantee is not technically possible for newly formed clubs, competitions with incomplete provider coverage, or teams with fewer than ten eligible senior matches in the supported history window. Such fixtures remain visibly blocked; no missing results are fabricated.

## Findings from the source/code audit

### Sources already present

1. **API-Football Pro** — an authenticated provider is already configured in production. The browser scan already:
   - fetches up to 99 recent fixtures per team;
   - discovers the provider's available team seasons when the fixture metadata omits the season;
   - continues into previous seasons from 2024 where necessary;
   - caches team-season discovery for 24 hours and persists partial history state;
   - counts distinct provider fixture IDs, and accepts only completed senior results before the target kickoff.
2. **Shared API-Football season archive** — imports the provider's European league/season catalogue, fixtures, and available standings/xG into shared D1 tables. The importer already puts current and newest seasons first and uses the same durable API-Football circuit breaker as result sync.
3. **OpenFootball** — shared public archive. Latest known production health: 147/147 league-season entries complete and about 30,410 imported result rows.
4. **European public results dataset** — separate CC BY 4.0 dataset, 68/68 allow-listed competitions and about 36,087 results from 2024-01-01. It contains results only; it is not an xG, lineup, injury or odds provider.

The archive counters are source rows/fixture totals, not a guarantee of 10 eligible matches for every individual team. Sources overlap and are deduplicated when building model history. Counts must not be added together as if all rows were unique.

### Why teams still fail 10/10

- The browser result-history request may complete while some team samples remain below ten. Transport completion is not coupon/model readiness.
- The API-Football browser lookup is bounded by the account's confirmed remaining quota and reserves capacity for the live odds pages and other API operations.
- The shared archive import queue was deliberately throttled to two calls per 15-minute run (192/day), despite the already configured Pro subscription's 7,500 daily request allowance. This was an avoidable throughput bottleneck.
- The current model cutoff, eligibility and minimum-history policy must not be loosened to inflate the count. The previous chronological comparison did not support promoting 2024 live owner history in place of the validated 2025+ owner-history path.

## Selected implementation in this branch

### Safe API-Football archive acceleration

- Raise the latest main archive importer ceiling from 5 to 8 provider requests per 15-minute run.
- Keep the existing 500 ms minimum gap between provider requests (two requests/second, below the documented API-Football Pro rate limit).
- New theoretical ceiling: 8 x 4 runs/hour x 24 hours = **768 requests/day**.
- This is about 10.24% of the API-Football Pro allowance of 7,500/day, leaving more than 6,700 daily requests outside the archive ceiling for live scans, odds, results and other app operations.
- Every call still respects the shared API-Football circuit breaker. A provider throttle/cooldown stops requests; this change does not bypass rate-limit handling.
- Existing queue ordering remains current/newest seasons first. Catalog, fixture, standings and xG jobs share the same 768/day ceiling.

This is a ceiling, not a promise that 768 requests will be consumed every day. Actual progress depends on provider coverage, queue state, cooldowns and whether a season requires more than one request.

### Aggregate operations telemetry

A new read-only, public-safe health summary reports:
- API-Football catalogue years and completion state;
- season rows, distinct leagues, completed/queued/running/error/unsupported counts;
- current seasons waiting and supported/unsupported fixture coverage;
- imported API-Football fixture and verified result counts;
- the configured 8-request-per-run / 768-request-per-day ceiling.

It reports aggregate counts only, never team names, fixture IDs, owner IDs, keys or raw provider errors.

### Selected paid history source — Football Charts Commercial API

**Selected provider: Football Charts Commercial (€39/month), not Sportmonks.**

Why this is the best first paid supplement for Moneyball:
- The official API catalogue currently returns 102 competition entries, including the UEFA Champions League, domestic senior leagues, lower divisions, women's leagues and youth/development competitions. We will not import everything: the EUROPA geographic senior-men allow-list stays in force.
- The API offers 25,000 requests/day on Commercial, with season history back to 2015 except 2019/20 (newer competitions start later). The API supports one full results query for a competition/season and accepts a team filter.
- Commercial is required when other people use the Moneyball app; Free and Personal keys are explicitly restricted to personal/private use. The Commercial price is €39/month (plus VAT if applicable). The same free key is upgraded after payment; no API code change/key rotation is required.
- Paid plan xG and odds may be used for internal analysis/model inputs but, under Commercial purchases from 29 Dec 2026, raw xG and odds values must not be displayed to app users. Derived statistics and predictions may be shown. Attribute published results as "Data by football-charts.com". Raw response dumps or substantial extracts may not be redistributed.
- This is more cost-effective for the app than Sportmonks Pro (€249/month / up to 120 selected leagues). Sportmonks remains a fallback only if Football Charts fails the exact competition coverage audit.

### Live API coverage check performed

The official `GET /api/v1/leagues/` catalogue was read successfully without a key. The 102 entries were matched against Moneyball's existing 68-competition EUROPA senior-men manifest:
- 67 current manifest codes match directly;
- Serbia is covered under the provider's source code `serbia1` (Moneyball's manifest uses application key `serbia`);
- three additional in-scope domestic leagues are available: Belgium Challenger Pro League (`belgium2`), Slovakia Nike liga (`slovakia1`) and Slovakia 2. liga (`slovakia2`);
- women's and youth/development competitions are excluded, including the Belgium Challenger League U23 reserve teams at the fixture-row level.
- This gives a candidate extension from 68 to 71 senior competitions, subject to fixture-level verification and the current EUROPA league eligibility policy.

The unauthenticated results endpoint was successfully queried for 2025/26 on all three extra competitions:
- Belgium Challenger Pro League: 272 rows, 17 distinct team names (the provider includes U23 reserve sides, which must be filtered out).
- Slovakia Nike liga: 192 rows, 12 distinct team names.
- Slovakia 2. liga: 242 rows, 17 distinct team names; the response includes `stage='post'` for play-offs, which must be reviewed before using those rows.
These checks verify the endpoint's real response shape and season-level result availability, not all historical seasons or every team's eligibility.

### Purchase and activation boundary

- No Football Charts account, API key, trial, subscription or purchase has been created.
- Do not use a Free or Personal key in a multi-user Moneyball app. The Commercial key must be created/activated by the owner and stored only as the Cloudflare Worker secret `FOOTBALL_CHARTS_API_KEY`; never paste the key into chat or commit it to Git.
- Before enabling production import, the key-backed importer must enumerate the paid season catalogue, build the exact allow-list, verify each league/season response, filter women/youth/U23/reserve fixtures, enforce completed scores and pre-kickoff cutoffs, deduplicate against all existing sources, and store attribution/licence metadata.
- Import the new provider data into a source-specific, auditable path; do not label it CC BY 4.0 or mix its licence attribution with the existing open dataset. The existing European history reader must merge this source while deduplicating on canonical fixture identity and keeping the correct provider provenance.
- The provider's Coverage Explorer lists field completeness by competition and season. Results are needed for team-history eligibility; xG/odds are optional and must remain hidden from end users under the current Commercial terms.
- Because Commercial permits local storage in Moneyball's database but prohibits redistribution of raw data, only Moneyball's derived history/model use and allowed user-facing results/statistics should be exposed.
- **Important current reader boundary:** the existing EUROPA D1 reader currently uses API-Football owner history from 2025-01-01 and the CC BY public-results archive from 2024-01-01. It does not yet consume Football Charts data before 2024. The advertised 2015 depth therefore must not be counted as usable by Moneyball until a source-specific history-reader extension is implemented and chronologically backtested. The initial import should prioritise 2024+ results and fill the currently missing competition/season rows; older 2015–2023 results are a second-stage fallback only after a no-leakage benchmark proves that they improve readiness without harming probability calibration.

### Other sources rejected as first choice

- **API-Football Ultra/Mega:** not selected yet. The already-configured Pro daily allowance is 7,500, while the current archive batch was throttled to only 192 requests/day. First raise and verify the existing importer ceiling before buying more quota. API-Football remains useful for current fixtures, recent history and results where supported.
- **Sportmonks Pro:** useful coverage fallback, but materially more expensive and exact Moneyball competition/season/field coverage needs a trial audit.
- **football-data.org:** not selected for a full-Europe gap fill; its smaller packages cover only a fraction of the EUROPA manifest.
- **Flashscore/SofaScore scraping:** rejected as a production dependency without written permission for automated ingestion.


## Quality and isolation rules preserved

- EUROPA only; GLOBAL importer and coupon rules are unchanged.
- Senior men's European competition scope remains enforced.
- History must be distinct, verified, completed and strictly before kickoff.
- No synthetic results, xG, odds, lineups, injury records or standings are generated.
- Existing ten-match team-history gate, 55% model coverage and P>65% calibrated probability gate remain unchanged.
- No existing predictions, coupons, frozen odds, results, bankroll transactions or settlements are rewritten.
- This branch changes importer scheduling/telemetry only; it does not automatically make a fixture eligible when its true source history is still short.

## Files changed

- `server/utils/d1-european-season-archive.ts`
- `server/utils/d1-european-season-archive.test.ts`
- `server/utils/d1-european-archive-health.ts`
- `server/utils/d1-european-archive-health.test.ts`
- `server/routes/api/d1/health.get.ts`

## Validation and release boundary

This checkpoint describes the source changes on `feat/europa-history-archive-throughput-20261230`. Unit tests were added but have not yet been executed in a CI runner. No GitHub Actions workflow was triggered, no production D1 write was made, and no Cloudflare production deployment is claimed.

Before merge/deploy:
1. Run the exact branch test suite, type-check, Worker build and Wrangler dry-run in an available cloud runner.
2. Verify Cloudflare preview build.
3. Merge only after all blocking validations pass and deploy the Worker.
4. Read the new production `api_football_european_archive` telemetry after scheduled archive runs.
5. On the authenticated Android EUROPA scan, compare per-team short/full history samples and confirm that additional archived results actually move blocked teams to >=10.
6. If supported API-Football seasons finish but eligible teams remain below ten, activate the Football Charts Commercial key and run the exact 68+3 competition/season coverage audit before production import.
