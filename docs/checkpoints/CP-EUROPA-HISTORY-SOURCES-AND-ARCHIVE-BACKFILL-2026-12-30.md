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

- Raise the archive importer ceiling from 2 to 8 provider requests per 15-minute run.
- Keep the 1-second minimum gap between provider requests.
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

### Source purchasing decision

**Do not upgrade API-Football immediately.** Pro's daily quota is much larger than the current importer ceiling, so a higher daily plan does not solve missing competition/season coverage. The first step is to clear the existing supported archive queue at the new bounded rate and inspect the resulting 10/10 readiness.

If verified league/team gaps remain after that, the selected paid-source trial candidate is **Sportmonks Football API Pro**:
- public pricing lists up to 120 selected leagues;
- the advertised plan includes a 14-day trial;
- the plan's documented call rate is substantially higher than the Moneyball archive importer needs;
- the provider states that historical depth and field availability vary by league and that older seasons may require an add-on.

No Sportmonks account, trial, key, API call, purchase or production integration has been created. Coverage for Moneyball's exact 68 competition manifest (and any requested second tiers) has not yet been individually verified. A trial must first prove coverage for every target competition, fixture/result completeness, historical seasons, stable IDs, update timestamps, legal use and result quality before any production import.

Football-data.org was not selected as the first paid supplement: its €29/month light package covers 12 competitions, while the package broad enough for 68 target competitions is more expensive. Flashscore/SofaScore scraping and other sources without explicit automated reuse rights are not acceptable production dependencies.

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
6. If provider-supported seasons finish but eligible teams remain below ten, run the Sportmonks trial coverage audit before deciding whether to pay or integrate a second provider.
