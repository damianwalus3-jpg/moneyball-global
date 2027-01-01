# CP — EUROPA client/server retryable price rejection parity — 2027-01-01

## User evidence

At 19:22 Europe/Brussels, the user retried the same completed EUROPA scan `85a1d010-0060-489b-9115-0ad122f0d807` after opening the direct production Worker origin. The previous browser `Failed to fetch` problem was gone. The generator returned:
- 1 candidate / 1 unique fixture.
- MAIN: 1 evaluated, 1 locally eligible, 1 passed the local quote/EV preflight.
- MEGA: 1 evaluated, 1 locally eligible, 1 passed local quote/EV preflight.
- JACKPOT: 1 evaluated, 0 eligible because calibrated P was below 80%.
- TADZIA: 1 evaluated, 0 eligible because EV did not reach +5%.
- persisted coupons: 0; persisted legs: 0.
- The report also shows 634 in-scope predictions, 3 inactive models, 91 rejected by status/decision, 401 with P<=65/no P, 24 below 10/10 team history, and zero missing model evidence.
This demonstrates the coupon-page GET now loads and the generator reaches candidate checks; it does not prove a coupon was written.

## Confirmed code defect

The browser candidate policy `isCouponCandidateForFreshQuote` already treated the exact rejection reason
`Brak potwierdzonego kursu przedmeczowego dla tego rynku i selekcji.`
as retryable after a historical confirmed prematch quote could be used.

The authoritative server boundary `isEligibleCouponPredictionForFreshQuote`, called by `/api/d1/coupons` before any write, did not contain that same reason in its retryable allow-list. Therefore a qualifying prediction could appear as locally eligible in the report but be rejected by the server as `PREDICTION_NOT_ELIGIBLE` when its persisted prediction verdict remained `ODRZUCONY` for exactly that reason.

The screenshot does not expose the selected prediction's exact `rejection_reason`, so this is a confirmed parity defect that matches the observed symptom, but final confirmation for that individual prediction still requires the production write report after deployment.

## Changes in this branch

- Introduced one shared `RETRYABLE_COUPON_PRICE_REJECTION_REASONS` allow-list in `src/lib/domain.ts`.
- Both browser candidate selection and server coupon eligibility now call the same `isRetryableCouponPriceRejection` helper.
- Added regression tests proving the exact historical-prematch no-quote reason is accepted by both paths, while unrelated rejections remain blocked.
- Strict history, evidence, probability, odds provenance, MAIN 1.40 and EV +3%, JACKPOT P>=80%/EV +5%, and TADZIA EV +5% remain unchanged.
- GLOBAL continues using the same stricter, scoped policy; the shared helper only covers the same pre-existing narrow retry reasons used by browser eligibility.

## Verification required

- PR CI must pass tests, TypeScript, app build, Worker build, Cron validation and Wrangler dry-run.
- Production Worker deploy must succeed.
- Authenticated Android acceptance must show the exact server write rejection is gone, a saved coupon ID is returned, and coupon-page read-back confirms that coupon's exact leg and odds snapshot.
- If the production candidate has a different rejection_reason, use the displayed `Odrzucenia na zapisie D1` diagnostics to identify that separate cause; do not broaden the allow-list or lower quality gates.
- Do not claim a saved coupon until its ID and exact legs are read back from D1.
