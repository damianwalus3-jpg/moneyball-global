# CP — EUROPA newest confirmed odds and full fixture probe coverage — 2027-01-01

## User requirement

For every eligible European fixture, use the most recent real, confirmed pre-match odds observation available for the exact market and selection. Do not select an older price only because it belongs to a preferred bookmaker or produces a better EV. Make a larger, quota-safe attempt to retrieve missing fixture odds.

## Audit findings

1. The immutable odds history correctly retained the last valid observation per fixture/provider/bookmaker/market/selection, with a pre-kickoff timestamp, named source, exact market mapping, prematch phase and unsuspended state.
2. The final selector then ranked bookmaker preference ahead of capture time and considered EV-qualified prices before the latest observation. This could select an older Bwin price over a later Unibet/other-bookmaker price, or even choose an older, higher-EV quote instead of the newest quote. That did not match the user's explicit "last price found" requirement and could make the displayed decision price stale.
3. EUROPA fixture-specific price recovery was arbitrarily capped at 30 fixtures per scan. The provider quota guard already independently limits actual requests, so the 30-item cap could defer otherwise eligible fixtures on a normal European slate.

## Changes in this branch

- `server/utils/d1-historical-coupon-odds.ts`: after strict source/market/selection/pre-match validation, select the observation with the latest `captured_at` across bookmakers. Provider preference is only a deterministic tie-breaker when capture times match.
- EV and odds thresholds are no longer used to cherry-pick a different, older quote. The selected latest quote is passed to the existing model/market decision stage, which still applies the existing probability, minimum-odds, EV +3%, and stricter coupon-type gates.
- Existing quote validity requirements remain unchanged. Live, suspended, future-dated, unverified, incorrectly mapped or source-less prices are rejected.
- `src/lib/api-football-browser.ts`: raise the EUROPA fixture-specific probe ceiling from 30 to 100. Actual request count remains bounded by the verified API-Football per-minute/daily quota, remaining page budget, pacing and reserved headroom. GLOBAL probe limits are unchanged.
- `server/routes/api/d1/scan/run.post.ts` and `src/lib/d1-api.ts`: label the policy as `LATEST_CONFIRMED_PREMATCH_THEN_EV_GATE` for EUROPA while leaving GLOBAL as `GLOBAL_BETA_NO_ODDS`.
- `server/utils/d1-historical-coupon-odds.test.ts`: regression coverage proves that a later bookmaker poll beats an older Bwin quote even with the same capture timestamp; identical timestamps receive no Bwin preference; and an older high-EV price cannot replace the newest quote when the latest EV fails.

## Financial and source integrity

- No price is fabricated for a fixture with no provider offer.
- A missing quote remains missing and blocks a financial coupon until exact source evidence is available.
- Historical pre-kickoff prices remain labelled as last-confirmed observations, not live bookmaker offers.
- The coupon writer continues to revalidate the exact immutable observation/source quote IDs and price evidence.
- Previously saved coupon legs and their locked prices are not rewritten.
- No changes to the GLOBAL G3/G4/G6 model or bookmaker flow.

## Verification — merged and deployed 2027-01-01

- PR #903 merged to `main` at 21:18:02 UTC: https://github.com/damianwalus3-jpg/moneyball-global/pull/903.
- Merge commit: `35bf6e4bfe4eadf5e980af2f1768adf70e9109a5`.
- Exact PR-head CI run #53200853925: SUCCESS — tests, TypeScript, application build, Cron validation and Wrangler dry-run all passed.
- Post-merge main CI run #53201097227: SUCCESS.
- Cloudflare Workers production build check: SUCCESS; build ID `87a83383-a768-49b7-bfba-b900297fbe5c`.
- Cloudflare production deploy run #53201097282: SUCCESS at 21:19:59 UTC.
- Production G4 read-only odds audit run #53201097263: SUCCESS.
- Post-deploy public health check: `ok=true`, `schema_ready=true`, all four D1 databases ready at 37/37 migrations with no missing tables. European public history remains complete: 68/68 leagues and 36,087 results from 2024-01-01.
- No database migration or destructive data change was performed by this repair.

## Remaining authenticated acceptance

- A manual EUROPA scan after the deployment has not been run from the user's authenticated Android browser. The browser-local API-Football key and user session are not available to the CI/deployment environment.
- Run one manual EUROPA scan and verify: the ODDS mirror stage succeeds; fixture list and odds-page completeness are reported; odds fixture-probe counters cover every eligible missing/stale fixture subject to real API quotas; each chosen quote shows bookmaker, provider and capture/poll/price timestamps; financial coupons are saved/read back with matching immutable observation IDs and legs.
- If no real quote exists, the fixture must remain without a price; never fabricate odds or report a stale historical snapshot as a live offer.
- Coupon read-back and bankroll/ledger reconciliation remain separate acceptance checks.
- Do not increase whole-product completion from this isolated fix. The 71.67% metric in project docs is only the GLOBAL Stage 3 engineering-readiness score, not whole-product completion.
