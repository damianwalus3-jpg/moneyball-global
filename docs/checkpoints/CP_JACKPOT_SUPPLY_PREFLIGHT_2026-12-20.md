# CP — JACKPOT unique-fixture supply preflight (2026-12-20)

Date: 2026-12-20 (Europe/Brussels)
Branch: `fix/jackpot-three-leg-supply-preflight-20261220`

## Defect

The authenticated daily coupon generator computed the minimum number of unique fixtures as:

`missing MAIN + 3 × missing MEGA + 1 × missing JACKPOT`

This counted each JACKPOT coupon as one fixture. In production, however, JACKPOT is created with `targetLegs: 3`, and its candidate builder returns three fixtures. A daily full package therefore needs:

- 3 fixtures for three MAIN single coupons;
- 6 distinct fixtures for two MEGA three-leg coupons;
- 3 further distinct fixtures for one JACKPOT three-leg coupon.

Full package total: **12 unique fixtures**, not 10.

The incorrect preflight could allow a 10- or 11-fixture supply to pass. MAIN and MEGA could then be written, but JACKPOT would receive fewer than three legs and fail at the server boundary, leaving an incomplete batch. Conversely, a nine-fixture supply can correctly satisfy MAIN+MEGA but not the complete daily set.

## Fix

- Added `requiredUniqueMatchesForAutomaticCouponPackage` to count one fixture per MAIN and three per MEGA/JACKPOT.
- Reused it in `buildAutomaticCouponPackage` and in the authenticated `/mecze` generator preflight.
- Updated the Polish UI outcome to state required and available unique fixture counts and that no incomplete package was written when supply is insufficient.
- Added regression tests: the full package requires 12 unique fixtures; 11 returns null; 12 produces 3 MAIN, 2 MEGA and a 3-leg JACKPOT with 12 distinct fixtures.

## Safeguards unchanged

- Strict P > 65%.
- Fresh confirmed pre-match bookmaker quote and EV >= +3% checked by server at save time.
- Frozen first-confirmed quote, no synthetic/stale quote, and no quote/EV relaxation.
- European fixture scope, today's Brussels kickoff, no repeated fixtures or pending coupon reuse.
- Existing MAIN / MEGA / JACKPOT package sizes, 2.80–3.00 JACKPOT total-odds band and €5 virtual stake.
- No change to Poisson model, live prediction probabilities, historical user coupons, results or bankroll.

## Verification required

- Full Moneyball CI, including tests, type-check, build and Cloudflare validation.
- Post-merge Cloudflare deploy and four-D1 verification.
- Authenticated Android E2E is still needed to verify real current-day supply and actual fresh bookmaker quotes; no claim about live hit rate is made from this code fix.
