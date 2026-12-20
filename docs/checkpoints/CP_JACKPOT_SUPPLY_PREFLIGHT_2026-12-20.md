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


## Final verification and production deployment — 2026-12-20

- The first CI attempt exposed an outdated package fixture in the test suite: the test supplied only 11 fixtures and expected an 11-leg package with a two-leg JACKPOT. That test data did not match the live API contract (`targetLegs: 3` for JACKPOT).
- The regression fixture was corrected to provide 12 unique matches. The three JACKPOT quotes are each 1.42, yielding a combined price of 1.42³ = 2.863, inside the existing 2.80–3.00 band.
- The corrected complete-package test now verifies:
  - 11 unique fixtures: no complete package is returned;
  - 12 unique fixtures: exactly 3 MAIN singles, 2 MEGA triples and 1 JACKPOT triple;
  - all 12 fixture IDs are unique across the full package.
- PR #349 merged to `main` as commit `06a911caab2afcbfb7803a06c694e97fc0356f23`.
- Post-merge Moneyball CI #2743 (run `50632385932`): **SUCCESS**, all 30 job steps completed, no failed steps.
- Cloudflare Deploy #1536 (run `50632386014`): **SUCCESS**, all 20 job steps completed, including deployment, read-only production SQL smoke tests and verification of all four production D1 databases with 16/16 migrations.
- Production Worker version: `c832450d-c1ae-45eb-b04f-d93707418bdf`.
- Production URL: `https://moneyball-global.damianwalus3.workers.dev`.
- Verified `main` HEAD: `06a911caab2afcbfb7803a06c694e97fc0356f23`.

## Remaining real-world verification

The code-level supply preflight and package structure are fixed and deployed. An authenticated scan from the user's Android browser is still needed to verify the current day's actual unique-fixture supply, fresh confirmed provider quotes and whether the live server accepts the complete six-coupon set. No improvement in coupon hit rate or profitability is claimed from this code fix.
