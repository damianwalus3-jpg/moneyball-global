# MONEYBALL — Kupony Tadzia strategy and implementation checkpoint
Date: 2026-12-20 (Europe/Brussels)

## User-authorized objective
Create an independently tracked series named **Kupony Tadzia**. The series is authored by the assistant's selection policy and must not be a relabelled MAIN, MEGA or JACKPOT coupon.

## Strategy
- Maximum one TADZIA coupon per Brussels calendar day.
- Exactly three legs on three different real fixtures.
- Consider only current-model predictions already selected by Moneyball, with sufficient verified model evidence, eligible European senior men's competition, scheduled future kickoff today in Europe/Brussels, and probability strictly greater than 65%.
- Reserve every match already used by an active coupon or by the day's existing automatic MAIN/MEGA/JACKPOT/TADZIA coupons. TADZIA is considered only after the standard groups have been processed, so it cannot consume fixtures from MAIN/MEGA/JACKPOT.
- Within the remaining fixture pool, choose the highest-probability eligible prediction per canonical fixture; no repeated real fixture even when provider IDs differ.
- Every TADZIA leg must have a fresh, confirmed, unsuspended pre-match quote no older than six hours and an individual expected value of at least +5%, calculated from that model probability and the current quote.
- The D1 server enforces the +5% threshold independently for each leg, including a manual quote only if it passes the same freshness and confirmation checks. Existing coupon types keep their original +3% EV gate.
- Fixed virtual stake is exactly EUR 5 for the coupon. No real-money bets are placed.
- If three additional unique eligible fixtures do not remain, or any of the three legs fails the current quote / EV checks, do not save a TADZIA coupon. No lower-probability forced fill, stale price, or weakened EV fallback.
- A dedicated daily idempotency request ID prevents a second TADZIA coupon for the same Brussels day. The D1 server requires the canonical Brussels-day request ID, rejects requests containing more than one TADZIA coupon, and checks prior TADZIA records for that owner/day before writing.

## Why this construction
The normal Moneyball daily groups already reserve and consume their own matches. TADZIA is deliberately an additional coupon built from the remaining independent candidates. This limits overlap and provides a separate record of the assistant-authored selection policy. The >5% per-leg EV threshold is stricter than the standard minimum and is meant to demand better current pricing, not to promise a win.

## Implementation scope
- New coupon type: `TADZIA`.
- D1 write request, server parser, current-quote selector and EV gate support the new type. TADZIA must contain exactly three legs; JACKPOT's legacy variable-leg behavior remains unchanged.
- Server chooses the 5% minimum only when coupon_type is TADZIA; all other existing coupon types retain 3%.
- Automatic daily generator adds a final TADZIA group after MAIN, MEGA and JACKPOT, with one daily coupon maximum and canonical fixture de-duplication.
- Kupony page, Dashboard, Statistics, coupon analytics, date navigation and clean-history policy show TADZIA independently.
- Clean-history cleanup explicitly preserves TADZIA and reports it in the preview/result.
- Legacy Supabase `saveCouponBatch` is deliberately blocked for TADZIA. The existing Supabase legacy coupon-leg trigger does not allow this additional type, while the active application coupon-write path is D1. No Supabase trigger/migration is changed.
- No D1 schema migration is required: D1 `coupons.coupon_type` is TEXT and `target_legs` already accepts 3.
- No production database writes, historic coupon edits, stake edits, bankroll changes, or model probability changes are included.

## Files
- `src/lib/types.ts`, `src/lib/domain.ts`, `src/lib/d1-api.ts`
- `server/utils/d1-coupons.ts`, `server/utils/d1-current-coupon-odds.ts`
- `server/routes/api/d1/coupons.post.ts`, `server/routes/api/d1/coupons/cleanup.post.ts`
- `src/routes/_authenticated/mecze.tsx`, `src/routes/_authenticated/kupony.tsx`, `src/routes/_authenticated/panel.tsx`, `src/routes/_authenticated/statystyki.tsx`
- Coupon type analytics, history, tests, README and project context index.

## Validation added
- D1 parser accepts TADZIA with exactly three legs and rejects a one-leg TADZIA request.
- Quote selector has a test for a 5% minimum EV, separate from the existing 3% behavior.
- Daily idempotency key has a distinct suffix from MAIN/MEGA/JACKPOT and other dates.
- Analytics and clean-history tests keep TADZIA separate.

## Safety and verification state
- Implementation branch: `feat/kupony-tadzia-daily-20261220`.
- Pending PR review, complete CI, and Cloudflare release verification.
- No claim is made that this feature is already live, that a coupon has been created, or that its hit rate is improved.
- After deployment, one user-authenticated Android scan is required to verify the additional TADZIA group, exact three distinct fixtures, source/quote timestamps, per-leg EV >= +5%, and one EUR 5 virtual stake.
- Future performance must be tracked separately using settled hit rate, Brier score, sample size and recorded ROI. No accuracy or profit guarantee.

## Do not change
- Existing MAIN/MEGA/JACKPOT selection logic, odds lock, standard +3% EV threshold, €5 stakes, settlements, result-source agreement or historical records.
- Do not use any stale or synthetic price.
