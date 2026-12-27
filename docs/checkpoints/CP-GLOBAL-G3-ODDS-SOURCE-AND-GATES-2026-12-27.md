# GLOBAL G3 source and gate checkpoint — 2026-12-27

## Production deployment completed

The following changes are merged to `main` and deployed to the production Cloudflare Worker:

- PR #678 / commit `c721e4f1214dcc8c958de41feda525bec9f8ef52`: bounded API-Football Pro recent GLOBAL G3 odds importer, authenticated route, and GLOBAL panel action.
- PR #679 / commit `d1537ccfcaa0897383a2e1bf1f0a91df14a3b558`: shared API-Football circuit-breaker integration; importer cooldown is durable and shared with the other server-side consumers.
- PR #680 / commit `41a989878e5dbb02673a28b0057f7eb29426dcec`: aggregate, non-sensitive importer status in `/api/d1/health`.

Verified production runs:
- API-Football importer deploy: [52163059582](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/52163059582) — SUCCESS.
- Shared cooldown deploy: [52164766546](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/52164766546) — SUCCESS.
- Health progress deploy: [52165786481](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/52165786481) — SUCCESS.
- Main CI: [52165786479](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/52165786479) — SUCCESS.

Production health confirms API-Football key configured, transport currently `direct`, all four D1 databases ready and migrations 29/29. EUROPA data/gates were not changed by these PRs.

## API-Football recent-history importer

- Uses existing verified GLOBAL owner fixtures and exact original API-Football fixture IDs.
- Requests `/odds?fixture={fixture_id}`; accepts only exact fixture/country/competition/kickoff matches and full, unambiguous 1/X/2 bookmaker triplets.
- Uses the provider's real source `update` timestamp; rejects any price timestamp after kickoff or outside the evidence window. Capture time is never substituted for price time.
- Immutable rows are stored under the G3-recognized `API-Football` provider identity.
- One step is capped at 25 fixtures, reads provider daily/minute quota, preserves a daily reserve, persists its cursor and respects the shared circuit breaker.
- Automatic scheduled resumption is deployed. The authenticated GLOBAL panel also has a manual one-step action.
- API-Football's historical odds window is only seven days; this is a recent supplement, not a way to restore October/November prices.

Latest production health read on 2026-12-27T20:41:13Z:
- `global_g3_apifootball_recent_history.status=deferred`
- targets: 22 total / 0 processed / 22 pending
- quotes saved: 0
- last reason: `API_FOOTBALL_SHARED_COOLDOWN_ACTIVE:results_sync`
- latest results-sync cooldown: `2026-12-27T21:30:46.000Z` (22:30:46 Europe/Brussels).
- No manual retry loop is allowed. The importer will only resume when the shared breaker permits a request.

## G3 production evidence

Latest owner G3 read-only audit after the importer was deployed: workflow run [52163059537](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/52163059537), artifact `17996224360`, generated `2026-12-27T19:56:12.722Z`.

Verified report:
- 3,098 source rows read, no truncation.
- 1,757 eligible owner GLOBAL fixtures in the fixed chronological 60/20/20 sample.
- Split: development 1,054; validation 351; untouched holdout 352.
- Existing quote evidence: 120 valid rows, 20 complete provider/bookmaker 1X2 triplets.
- Those 20 triplets belong to only 2 fixtures, both in untouched holdout.
- Validation fixtures with market quotes: 0.
- Holdout fixtures with market quotes: 2.
- TipsAudit public CC-BY-4.0 feed: 9,663 source rows, 0 exact fixture candidates, therefore 0 validation or holdout imports.
- G3 gate: `BLOCKED_MARKET_COMPARISON_UNAVAILABLE`.
- Importer target count of 22 lies in the recent/holdout tail. It cannot fill the older validation period on its own.

Do not change chronological sample boundaries, sample minima, accepted market evidence policy, or generator gate. Do not treat 20 triplets on two matches as 30 independent fixture samples.

## G4 and G6 production audits

Latest G4 audit artifact from workflow run [52165983258](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/52165983258), generated `2026-12-27T20:20:32.301Z`:
- 1,728 GLOBAL quote rows in query.
- 10 distinct fixtures, 8 scheduled fixtures in the seven-day window.
- 1,326 fresh valid quote rows, 65 named bookmakers.
- 442 complete 1X2 fixture/provider/bookmaker triplets across 8 fixtures.
- G4 audit: `PASS`.
- This is a point-in-time operational quote audit, not a profitability claim. Each candidate still needs its exact market/selection probability and EV >= +3%.

G6 audit artifact from workflow run [52165983321](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/52165983321), generated `2026-12-27T20:20:28.305Z`:
- status `BLOCKED`, gate `G6_BLOCKED`.
- reasons: `NO_GLOBAL_COUPON`, `NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT`, `NO_GLOBAL_SETTLEMENT_IN_LAST_24H`.
- There are zero official GLOBAL coupons and therefore no verified complete official GLOBAL coupon lifecycle to audit.

The GLOBAL generator remains locked. A green CI workflow or a G4 PASS does not make G3 or G6 pass.

## Historical source research and decision

### Best technical fit: TotalCorner API

Official TotalCorner documentation:
- 1,700+ football leagues/cups, 2.5M+ matches back to 2014.
- `/match/bookmaker_odds/{match_id}` returns opening and closing odds plus the source time for up to 20 bookmakers, including 1X2; Bet365 history is available separately via `/match/odds/{match_id}`.
- The documented closing price is the last pre-kickoff quote; its response has `close.time`, and movement rows have timestamps. The API returns `X-Timezone`; timestamp conversion must honour that timezone.
- Free account trial: 30 API calls, valid 24 hours, no credit card. This is a proof-of-coverage trial only; it is not established to be enough to backfill 30 validation plus 30 untouched-holdout fixtures.
- One-time access: €12 for 7 days, no auto-renewal; €28 for 30 days. No purchase has been made or authorised.
- Terms grant personal, non-commercial use; business use should be cleared with TotalCorner first.

Official references:
- https://www.totalcorner.com/page/api
- https://www.totalcorner.com/page/historical-football-odds-api
- https://www.totalcorner.com/page/terms

Conclusion: TotalCorner is the strongest candidate for a timestamped historical backfill across the target leagues, but the account token is owner-controlled. It must not be added as a G3 source or used to change a gate until its licence/usage is appropriate, its coverage is measured against the exact owner target fixtures, and the actual response timestamps pass validation. A token must be stored as a Cloudflare Worker secret, never committed or sent in chat.

### Other inspected alternatives

- Apify `sports-odds-lab/football-odds-results`: claims 1,000+ competitions, 40+ bookmakers and historical odds back to 2005, with a free monthly platform credit. Its public output lists opening and last/closing odds but does not document an exact timestamp per closing price, so it is not currently proven to satisfy the G3 source-time evidence contract. It describes itself as scraping Flashscore; Flashscore/Livesport terms restrict scraping/aggregation without express consent. Do not ingest without appropriate permission and verified price timestamps.
- TotalCorner's free 30-request trial is too limited to assume it can meet both 30-fixture validation and 30-fixture holdout.
- OddsPapi historical endpoint remains blocked by the account's exhausted monthly plan quota until 2027-01-01. The source's docs say an exhausted plan quota blocks calls across endpoints; do not try to bypass it.
- API-Football's recent odds window cannot recreate older missing quotes.
- Football-Data.co.uk, private commercial datasets and unlicensed bulk scraping remain excluded from automatic import.

## Exact remaining requirements

1. Obtain a lawful historical quote source with exact target fixture identity and source-confirmed pre-kickoff closing evidence across the fixed validation and untouched-holdout samples.
2. Run the separate G3 read-only audit and verify at least 30 distinct validation fixtures and 30 distinct untouched-holdout fixtures with full 1X2 evidence and no leakage.
3. Continue to require exact per-candidate odds/selection and EV >= +3% for G4.
4. Only after G3 and G4 pass, run an explicitly controlled GLOBAL test-coupon lifecycle with dual-source result verification and exactly-once wallet stake/return evidence to establish G6.
5. Keep generator locked until all three gates pass.

No project-wide completion percentage is updated by this checkpoint.
