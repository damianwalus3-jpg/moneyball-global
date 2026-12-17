# Coupon selected-type visibility fix — 2026-12-17

## User-observed issue
The Android coupon cards show the fixture, competition, status and price, but the selected market/selection is not prominent or can disappear from the saved-leg view.

## Root cause and changes
- The saved coupon leg already stores `prediction_type` and `pick`, but `normalizeD1CouponLeg` rebuilt both only from the linked prediction and discarded the persisted leg fields as fallback.
- Updated normalization to preserve the saved market, selection and probability when enrichment is absent.
- Saved coupon cards now render a dedicated high-contrast “Wybrany typ” block and use the persisted leg market as a fallback.
- The formatter accepts the legacy `DC` alias as well as `DOUBLE_CHANCE`.
- Added regression coverage for preserving the saved leg values.

## Scope and invariants
- Presentation and read-normalization only. No production coupon, odds, stake, bankroll or settlement rows were changed.
- Existing rules remain unchanged: probability strictly above 65%, EV at least +3%, fresh confirmed pre-match odds, Europe-only and future fixtures, €5 virtual stake, MAIN 1 leg, MEGA 3 distinct matches, JACKPOT combined odds 2.80–3.00.
- Virtual/paper only; no real bets.

## Git state
- Branch: `fix/coupon-selected-type-visible-20261217`
- PR #203: https://github.com/damianwalus3-jpg/moneyball-global/pull/203
- Latest branch commit at checkpoint creation: see PR head.
- PR validation has not yet run the Moneyball CI workflow; do not claim tests/build/deployment passed.

## Existing main-branch blocker discovered during continuation
- Latest main CI run #50167374789 failed during TypeScript validation, after 345 tests across 45 files passed.
- Failure is in `server/utils/d1-dashboard.ts` (missing required `Prediction.note`; optional `data_coverage` type mismatch). This predates PR #203 and is not caused by the coupon UI change.
- The corresponding Cloudflare deploy run #50167374808 also stopped before build/deploy because of the same type-check failure. No new deployment is claimed.

## Database migration status — preserve accurately
- Cloudflare D1 has four production databases and all currently recorded migrations applied, but remains a parallel backend.
- `production_cutover=false` and `user_data_migrated=false`; Supabase is not yet fully replaced.
- Supabase public gateway currently returns HTTP 402 `exceed_egress_quota`; no credential bypass or data deletion is allowed. Resolve the plan/quota restriction and complete verified user-data migration/auth/dashboard flows before cutover.
- Do not claim Moneyball is fully migrated away from Supabase.

## Next steps
1. Run PR #203 Moneyball CI and resolve any new errors.
2. Fix the pre-existing `server/utils/d1-dashboard.ts` TypeScript errors in a separate focused change.
3. Merge/deploy the UI fix only after validation and successful Cloudflare deployment.
4. On Android, reopen Kupony and confirm every saved coupon leg visibly shows the actual market and selection (e.g. `Double Chance · X2`, `Over 2.5`, `1 · wynik 1X2`).
5. Continue the D1 migration only with verified data/auth/read-write checks; no full cutover claim until every acceptance check passes.
