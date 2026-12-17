# Coupon selection and settlement-history checkpoint — 2026-12-17

## Requested behavior
- MAIN: one approved selection with the highest model probability (lowest model-implied chance of losing).
- MEGA: exactly three distinct fixtures, selecting the top three approved picks by probability.
- JACKPOT: variable number of distinct fixtures, selecting only approved picks with fresh confirmed odds, target combined odds 2.90 and hard range 2.80–3.00.
- Every coupon stake remains fixed at EUR 5. Existing approval, history, EV and odds freshness gates are unchanged.

## Implemented in branch
- JACKPOT target constants changed from 2.85–3.15 to 2.80–3.00, target 2.90.
- MAIN now uses the tested single-pick builder; MEGA continues to use the 3-leg builder.
- Coupon page financial history now totals settled gross payouts, lost stakes and net balance. Each won coupon shows payout and net profit; lost coupons show the stake loss; void coupons show refunded stake.
- Supabase legacy result-sync repair selection now includes variable-leg JACKPOT coupons in its settled-coupon reconciliation pass. It uses actual stored coupon_legs count (1–20) for JACKPOT instead of the legacy target_legs=3 marker.
- Existing D1 coupon page assembly, finance calculator and save parser from PR #148 already support variable-leg JACKPOT records and calculate settlement from actual legs.

## Automatic settlement blocker — verified live
- Supabase cron job `moneyball-results-sync-every-10m` is active every 5 minutes, but that cron's `net.http_get` requests are being rejected by Supabase Edge with HTTP 402 on 2026-12-17 (including 12:10 UTC). PostgreSQL cron run status `succeeded` only means the request was queued; it does not mean the Edge Function ran successfully.
- The current Supabase results-sync function writes the legacy Supabase tables. Production MONEYBALL coupon UI now reads Cloudflare D1; project health still explicitly reports `production_cutover=false` and `user_data_migrated=false`. Therefore the legacy cron cannot be claimed to settle new D1 coupons.
- A D1-native scheduled result importer and D1 coupon reconciliation path are still required before next-day automatic settlement can be claimed. API-Football direct Cloudflare egress has previously returned RATE_LIMIT; its dedicated-egress relay is not activated. Do not rely on that direct path or invent scores.
- Keep unverified, conflicting or unavailable scores pending. Only verified final scores may settle a prediction/leg. Coupon payout and bankroll ledger writes must be idempotent and exactly once.

## Verification pending
- PR CI and production deployment for the selection/history UI changes.
- D1-native automated result-sync design/implementation, including an independently verified result source, scheduled execution, settlement of predictions and coupon legs, and atomic payout/bankroll reconciliation.
- Authenticated Android E2E: save each of MAIN, MEGA and JACKPOT; verify the locked odds, result statuses, payout, loss and net balance after actual final scores.
