# MONEYBALL — automatic coupon validation retry checkpoint
Date: 2026-12-17

## User goal
After each successful Europe/Brussels daily scan, automatically create virtual MAIN, MEGA and JACKPOT coupons under the existing strict rules. No real-money bets.

## Production evidence from Android scan (17 Dec 2026, 14:57 Brussels)
- 38 European fixtures; 34 analyzed; 32 with model picks.
- 2 without verified history; 2 without fresh odds.
- 2,245 odds imported; 35/38 fixtures had odds coverage.
- 420 existing predictions reused with immutable odds; 0 new predictions.
- Automatic coupon save failed with MATCH_NOT_ELIGIBLE / “Kupon może zawierać tylko kwalifikujące się mecze dzisiejsze.”
- Team history sync was complete: 76/76 requests, 539 verified results.
- API-Football key remains in browser localStorage. Never move it to repo, D1, or scheduled server jobs.

## Existing rules — preserve exactly
- Probability strictly greater than 65%.
- EV at least +3%.
- Fresh confirmed pre-match odds from any API-Football bookmaker; first confirmed odds remain immutable.
- European eligible senior men's fixture, Brussels date today, kickoff in future, scheduled/not live/not finished.
- MAIN one leg; MEGA exactly three legs; JACKPOT 1–20 legs with combined odds 2.80–3.00.
- €5 virtual stake per coupon.
- No repeated match between generated coupons or matches in pending coupons.
- Virtual records only; never place real bets.

## Changes in this branch
Branch: `fix/auto-coupon-validation-retry-20261217`
- `src/lib/d1-api.ts`: preserve server validation code and exact `match_id` / `prediction_id` in thrown errors. This makes the rejection actionable rather than generic.
- `src/routes/_authenticated/mecze.tsx`: if D1 rejects a fixture specifically as MATCH_NOT_ELIGIBLE, exclude that exact fixture and rebuild/retry the same coupon type from remaining eligible candidates (up to 12 attempts). Other errors still fail visibly; no thresholds or server safety checks are bypassed.
- Branch commits: `f72b2299207e29160ebb0a5544721702c6111804`, `93981f3d75240df9b7f93a1b0d562365b1d38492`.

## Verification still required
1. PR CI must pass tests, typecheck, build and Wrangler dry-run.
2. Merge only after successful CI.
3. Confirm Cloudflare Worker deployment and D1 verification for the exact merge commit.
4. User must run a fresh scan from Android (key remains local) to prove MAIN/MEGA/JACKPOT are written to D1. Inspect actual coupons and €5 ledger transactions.
5. If another error occurs, capture its exact code and IDs; do not lower rules or bypass server validation.

## Important
The retry addresses one observed race: fixture eligibility can change between client candidate selection and authoritative D1 validation. It does not claim that coupon generation is production-fixed until CI, deployment and a fresh mobile end-to-end scan are verified.
