# Result-sync reliability checkpoint — 2026-12-22 (PR #483)

Repository: `damianwalus3-jpg/moneyball-global`
Branch: `main`
Main commit: `1c7a5c1c97a4da1669ced02941fa1b3f5a6647c4`

## PR #483 — durable provider backoff
- Merged PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/483
- Merge commit: `1c7a5c1c97a4da1669ced02941fa1b3f5a6647c4`
- CI run `51095541510`: SUCCESS.
- Tests: 93 files, 1,097 tests PASS.
- Type-check: PASS.
- Build: PASS.
- Cloudflare Cron bundle verification: PASS.
- Wrangler Worker binding dry run: PASS.
- Post-merge Moneyball CI `51095880452`: SUCCESS.
- Cloudflare deploy `51095880355`: SUCCESS.
- D1 migration workflow: SUCCESS; no schema migration was needed.

### API-Football
Production health previously showed `api_football_transport=direct` and repeated `RATE_LIMIT` from the scheduled results sync. The app has an OCI Always Free dedicated-egress guide at `services/api-football-egress/README.md`, but no relay is provisioned/configured in production yet.

Change:
- Direct/shared Cloudflare egress: 6-hour cooldown after a result-sync 429, instead of retrying every 30 minutes.
- Dedicated relay: retains the existing 30-minute cooldown.
- The cooldown is stored in the existing result-sync run summary; no new D1 table/migration.

### TheSportsDB
Production had returned HTTP 429 on a request and skipped remaining TheSportsDB lookups for that run.

Change:
- Added durable exponential cooldown in the existing result-sync run summary.
- 1 hour after first 429, doubling per consecutive 429, capped at 24 hours.
- Successful TheSportsDB HTTP response resets the failure count.
- Cooldown-state read/parse errors fail closed briefly.
- Other independent sources continue to be queried while a provider is paused.

New files:
- `server/utils/d1-the-sports-db-circuit-breaker.ts`
- `server/utils/d1-the-sports-db-circuit-breaker.test.ts`

## Prior result mapping
PR #482 remains merged and deployed:
- Romania -> ESPN `rou.1`, live verified HTTP 200.
- Its first production effect is not yet confirmed; the latest production result-sync record still predates that deployment and therefore still says Romania / Liga I was unmapped.

## Latest read-only production state seen after PR #483 deployment
Health endpoint returned `ok=true`; all four D1 databases were ready with 17/17 migrations and no missing tables.

However, the latest visible scheduled result-sync row was still:
- scheduled `2026-12-22T15:00:46Z`, completed `15:01:29Z`, status `partial`.
- 203 due matches; 171 verified results saved, 0 predictions settled, 0 coupons settled.
- The 171 count includes 171 previously stored dual-source verified results reused; do not describe them as 171 new confirmations in that run.
- API-Football direct transport: RATE_LIMIT; 2 requests made, 2 date requests skipped; cooldown until `15:30:46Z`.
- TheSportsDB: HTTP 429 after one request; seven later queries skipped.
- ESPN returned 18 fixtures across 8 league queries; no endpoint errors.
- OpenMatchday returned 7 fixtures across 8 competition files; 0 new confirmations.
- FootyNomad returned 7 fixture candidates.
- The latest Highlightly run was `15:15:26Z`, status success, 2 fixtures matched, 1 verified result saved.
- The 15:00 main run still showed Romania unmapped because it predates PR #482.

No subsequent main result-sync row was visible at the time of this checkpoint, despite the Cron bundle/deployment being successful. Check the next scheduled row and Worker scheduled-event logs before claiming the Cron path is healthy. If no new row appears, investigate Cloudflare Cron event delivery / scheduled-hook invocation, not the result provider matching logic.

## Important boundaries
- Result sync remains European senior men's settlement scope; Global Beta predictions remain analysis-only and excluded from settlement.
- Two independent exact source observations with agreeing final score/status are still mandatory.
- No single provider can settle a result; no thresholds, bankroll, coupon stakes, or financial data were changed.
- No new paid service was provisioned.
- Dedicated static egress remains the durable fix for API-Football shared-IP limits. Existing OCI guide explicitly restricts this to Always Free resources; it is best-effort, not an uptime SLA.
