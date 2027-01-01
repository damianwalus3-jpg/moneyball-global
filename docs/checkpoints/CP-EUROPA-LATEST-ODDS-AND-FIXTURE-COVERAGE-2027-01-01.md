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
- `server/utils/d1-historical-coupon-odds.test.ts`: regression coverage proves that a later Belgian alternative beats an older Bwin quote, and that an older high-EV price cannot replace the newest quote when the latest EV fails.

## Financial and source integrity

- No price is fabricated for a fixture with no provider offer.
- A missing quote remains missing and blocks a financial coupon until exact source evidence is available.
- Historical pre-kickoff prices remain labelled as last-confirmed observations, not live bookmaker offers.
- The coupon writer continues to revalidate the exact immutable observation/source quote IDs and price evidence.
- Previously saved coupon legs and their locked prices are not rewritten.
- No changes to the GLOBAL G3/G4/G6 model or bookmaker flow.

## Verification status

- Branch: `fix/europa-latest-odds-and-full-fixture-probes-20270101`.
- PR CI, TypeScript, app build, Cron validation, Wrangler dry-run and Cloudflare deployment: pending.
- Authenticated Android EUROPA scan after deployment: pending. It must confirm all listed fixtures were considered, the API probe stats show no unexplained 30-fixture truncation, and each found quote carries source/bookmaker/capture timestamps.
- Coupon read-back and bankroll/ledger reconciliation remain separate acceptance checks.
- No project completion percentage is increased by this isolated fix. The 71.67% metric in project docs is only the GLOBAL Stage 3 engineering-readiness score, not whole-product completion.
