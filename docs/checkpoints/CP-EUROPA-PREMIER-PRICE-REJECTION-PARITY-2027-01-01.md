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

## Final merge and production release — 2027-01-01

- PR #896 merged successfully: https://github.com/damianwalus3-jpg/moneyball-global/pull/896
- Squash merge commit: `aca3278ab552ce5305b56fa015f6a12a0ee285c4`.
- Exact-head PR CI run #4934 succeeded: 157/157 test files, 1,853/1,853 tests, TypeScript, app build, Cron validation, Wrangler dry-run all passed.
- Post-merge main CI run #4935 succeeded.
- Production Cloudflare deployment run #2156 succeeded.
- Published Worker version ID: `ab649edf-5957-410d-8269-9f3d53ca62ad`.
- Live production GET `/api/d1/health` after deployment returned `ok=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds each ready at 37/37 migrations with no missing tables.
- Live unauthenticated GET `/api/d1/coupon-page-data` returned HTTP 401 as expected; this verifies route reachability and auth protection but is not an authenticated user data read.
- Production login route loaded successfully.
- The Cloudflare deploy workflow skipped the schema-index checks/migration phase because this release changed no D1 schema. It completed the code build and production Worker publish successfully.
- Vercel integration remains rate-limited (100 deployments/day); this affects Vercel previews only. The Cloudflare production deploy is independent and succeeded.

## Remaining user acceptance

- User must open/refresh the direct production Worker origin, sign in, and rerun "Ponów ocenę z D1" for today's EUROPA scan.
- If MAIN is still locally eligible but no coupon ID appears, inspect the new "Odrzucenia na zapisie D1" area. The screenshots before this release did not show a server rejection code and therefore do not prove that the selected row had the exact retryable-prematch reason.
- Do not claim a saved coupon until a nonzero coupon ID and exact persisted leg (including source quote/observation snapshot) are read back from authenticated `/api/d1/coupon-page-data`.
- Do not weaken history, model, odds or EV gates and do not invent prices or coupons.
