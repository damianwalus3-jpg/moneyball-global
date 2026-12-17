# Moneyball — production checkpoint (2026-12-17)

## Verified releases
- Main: 7ad5565d286a81c6c7d887052ca6771e29108c70.
- PR #128: all named bookmakers, stable quote identity, strict quote timestamps, resumable pagination and D1 quote diagnostics.
- PR #129: idempotent Supabase SQL migration for bookmaker-aware uniqueness and immutable first quote.
- PR #130: EUR 5 stake for new picks and coupons; existing stored stakes are preserved.
- CI #1871 SUCCESS: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50003981809
- Cloudflare deploy #1277 SUCCESS: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50003981734
- PR #130 CI #1870 SUCCESS: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50003777645

## Odds pipeline
- API-Football browser scan requests all available bookmakers; no bookmaker brand allow-list.
- Backend, quote validation, scheduled predictor and coupon gate accept any named bookmaker.
- Payout quotes still require odds > 1, named bookmaker, supported market/selection, pre-match, unsuspended state and valid/fresh capture, poll and price timestamps. Fair-market, unknown, in-play, suspended, missing/future/stale quotes are rejected.
- Quote identity includes bookmaker to stop one bookmaker overwriting another for the same fixture/market/selection.
- First confirmed quote is immutable; subsequent scans do not overwrite it.
- Partial pagination can resume only when a completed scan saved a real remaining-page cursor. API account quota is refreshed before resuming.
- Stable quote IDs/deduplication prevent repeated imports from appending duplicates.
- OddsPapi is fallback-only if API-Football saved no usable prices and an OddsPapi secret is configured; production secret is not configured.
- Latest production query: 0 quotes captured in the previous 6 hours. An authenticated Android scan is still required to prove today's actual bookmaker coverage.

## Supabase SQL and Edge Functions
Applied and recorded migrations:
- 20261217073749 — accept_any_named_bookmaker_odds_and_immutable_first_quote
- 20261217074848 — standardize_new_moneyball_stakes_to_five_eur

Live functions deployed from current main:
- moneyball-predict v257: generic bookmaker validation, shared EUR 5 helper, preserve stored pending stake on refresh.
- moneyball-movi-odds-sync v22: bookmaker-aware upserts, no hard-coded five-bookmaker allow-list, strict provider timestamps.
Both functions retain their existing verify_jwt=false configuration. Cron schedules remain enabled (predict every minute; odds sync at 07:50 and 14:50 Europe/Brussels).

Live odds-table verification:
- 219,022 rows and 219,022 distinct keys with bookmaker included.
- New unique key: (provider, provider_fixture_id, bookmaker, market_group_id, market_id, selection_id).
- Legacy unique key without bookmaker is absent.
- Both quote triggers watch bookmaker/provider/fixture/timestamp/market/selection changes.

## EUR 5 stake
- Shared FIXED_STAKE_EUR=5 is used for new single picks, coupon saves, manual-odds promotion and scheduled new selected picks.
- New Supabase coupon INSERTs are forced to EUR 5 even if an old client sends 4.
- Existing coupon stake is immutable on UPDATE; old €4/€5/zero/PAPER records are not rewritten.
- Coupon-leg guard allows legacy €4 pending coupons to receive a missing leg, and current €5 coupons.
- Scheduled refresh preserves an existing pending pick's stored stake; new selected picks use €5.
- Read-only counts remain unchanged after migration: predictions 51,862 total (32,701 at €4; 18,534 at €5; 627 other); coupons 10 total (2 at €4; 5 at €5; 3 at zero/PAPER).
- No historical prediction, coupon, leg, settlement or bankroll rows were bulk-updated.

## Cloudflare D1 readiness (not full cutover)
Public health: https://moneyball-global.damianwalus3.workers.dev/api/d1/health
- ok=true, auth_crypto_ready=true, api_football_key_configured=true, schema_ready=true.
- Four D1 databases (main, predictions_a, predictions_b, odds) ready, 7/7 migrations, no missing tables.
- production_cutover=false and user_data_migrated=false. D1 is a parallel backend, not a fully completed cutover.
- CORE and both prediction shards are verified. Historical Provider Odds import is paused at 40,000/219,022; remaining archive rows are not fresh prices. Do not start the remaining import merely to raise a progress percentage.

## Live blocker: Supabase egress restriction
- Organization plan: Free.
- Database size observed: 797 MB; this is separate from the gateway restriction and is not established as its cause.
- Exact public gateway response: "Service for this project is restricted due to the following violations: exceed_egress_quota. The project owner must upgrade their plan or remove spend caps to restore service."
- Last 24-hour log window: 457 HTTP 402 responses, latest at 2026-12-17 07:53 UTC.
- SQL management operations and Edge Function deployments succeeded, but public REST/RPC/Edge Function invocation is still blocked. Cron job active status does not prove its HTTP call succeeded.
- Do not claim Supabase cron/runtime is restored or fresh quotes imported until public API returns 2xx and a real fixture-level scan succeeds.
- Do not bypass this with browser service_role credentials or an auth bypass. The owner must resolve the plan egress/spend-cap restriction in Supabase Billing/Usage or wait for quota reset. No billing change was made.

## Remaining acceptance checks
1. After Supabase egress is lifted, verify a public REST/RPC read and a successful scheduled prediction call; inspect the actual HTTP response, not only cron wrapper status.
2. On Android, open authenticated /mecze with the already-saved local API-Football Pro key and run one scan for a Brussels date with eligible future fixtures.
3. Check odds pages/total, fixture matches by API fixture ID, accepted bookmaker names, mapped fresh quote count and at least one non-Bwin quote if the provider returns one.
4. Verify source/bookmaker/capture time is shown, first quote is locked and coupon eligibility uses that same quote.
5. Verify new coupons use €5 while an existing €4 pending item remains €4 after refresh/settlement.
6. Do not claim full cutover until Android auth and dashboard, matches, predictions, coupons, results, bankroll and tracker read/write flows all pass.

No API key, setup code, user password, service_role key or other secret is stored here.


## Additional quota audit — both active Free databases exceed the storage allowance

A fresh project inventory and size query confirmed two active projects in the Free organization:

- moneyball-global. (project gzgeklcukrclgwbsmbsp): 797 MB database.
- moneyball-global-free (project xwrgfaarmwnguymresjy): 608 MB database.
- The organization is Free. Current official Supabase documentation lists 500 MB database size per Free project; both active projects exceed that allowance. The current logged gateway response specifically says exceed_egress_quota, so this is an additional potential restriction to check, not a claim that storage caused the current 402.
- Supabase's Dec 8, 2026 troubleshooting note says restrictions remain until all organization resources are below tier limits. After egress is reset or addressed, check database storage usage too. Do not delete predictions, coupons, results, odds or bankroll history to shrink a database without a verified backup and an explicit retention decision.
- Official references:
  - https://supabase.com/docs/guides/platform/billing-on-supabase (Free database size quota)
  - https://supabase.com/kb/troubleshooting/organization-remains-restricted-with-http-402-after-billing-cycle-reset-8fd0c1 (all resources must be below tier limits)
  - https://supabase.com/kb/faqs/platform/exceed-egress-quota (HTTP 402 restriction and immediate/periodic recovery options)
