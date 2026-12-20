# CP — automatic JACKPOT exact three-leg selection (2026-12-20)

Date: 2026-12-20 (Europe/Brussels)
Branch: `fix/automatic-jackpot-exact-three-legs-20261220`

## Defect found after the unique-supply fix

The daily automatic generator submits MAIN with `targetLegs: 1` and both MEGA and JACKPOT with `targetLegs: 3`. The JACKPOT candidate builder previously called the generic `buildJackpotCoupon` optimizer without fixing the leg count.

That optimizer searched all combinations from 1 to 20 legs and returned any combination in the 2.80–3.00 total-odds band. For example, two historical quotes at 1.70 × 1.70 = 2.89 passed the odds band and were returned as a two-leg candidate. The daily automatic save endpoint then rejected it because the caller explicitly requires three legs.

Therefore, the earlier 12-unique-fixture preflight fix was necessary but not sufficient: the selected JACKPOT candidate itself also had to match the endpoint's exact three-leg contract.

## Fix in this branch

- Added optional `requiredLegs` to `buildJackpotCoupon`. Existing generic callers that omit it retain the former any-leg optimizer behavior.
- The automatic live-quote candidate builder now calls `buildJackpotCoupon(candidates, 3)` and returns a historical-price candidate only when it has exactly three legs.
- If no exact three-leg historical combination is in the target odds band, the function returns the top three eligible distinct fixtures by model probability as quote-discovery candidates. These are not approvals: the server still checks fresh confirmed prematch prices, EV >= +3% and the 2.80–3.00 total band.
- `buildAutomaticCouponPackage` also requests exactly three JACKPOT legs.
- In exact-leg mode, the dynamic-programming search retains separate partial states by leg count and applies the state cap independently per leg count. This prevents a high-probability two-leg state at a similar total price from deleting a viable three-leg state.
- Added regression coverage for a two-leg 2.89 candidate with a three-leg fallback and for a same-price-bucket two-leg / three-leg search conflict.

## Related correction already deployed

PR #349 fixed the preceding unique-supply preflight:
- MAIN: one unique match per single;
- MEGA: three unique matches per coupon;
- JACKPOT: three unique matches per coupon;
- complete six-coupon set requires 12 unique fixtures.

PR #349 merged as `06a911caab2afcbfb7803a06c694e97fc0356f23`, with Moneyball CI #2743 SUCCESS and Cloudflare Deploy #1536 SUCCESS. Deployed Worker version: `c832450d-c1ae-45eb-b04f-d93707418bdf`.

This branch completes the JACKPOT leg-count contract after that preflight correction.

## Safeguards unchanged

- Strict P > 65%.
- Fresh confirmed prematch bookmaker quote and EV >= +3% at the server save boundary.
- Existing bookmaker priority, no synthetic/stale quote, and frozen first-confirmed odds.
- JACKPOT combined odds 2.80–3.00.
- No repeated fixtures across the daily group; no fixture reuse in active pending coupons.
- No change to Poisson model, live probabilities, MAIN/MEGA selection, €5 virtual stake, prior coupons or bankroll.

## Verification required

- Full Moneyball CI on this branch, including the exact-three-leg regression.
- Post-merge Cloudflare deployment and four-D1 verification.
- Authenticated Android E2E to confirm live current-day quotes can form and save a complete six-coupon package.

This is a coupon-construction correctness fix, not evidence of a higher historical hit rate or profitability.
