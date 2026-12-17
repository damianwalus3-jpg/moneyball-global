# Checkpoint — coupon selected-type visibility (main-based) — 2026-12-17

## Baseline
- Repository: `damianwalus3-jpg/moneyball-global`, branch `main`.
- Baseline main commit when this branch was created: `c6f6e1cd1b23de92be41d7f68af7cb6cd69d29bc` (includes PR #204).
- Previous coupon UI PR #203 was not merged: its CI failed before reaching a successful validation because it still carried the earlier D1 dashboard TypeScript error on its stale branch.
- New branch: `fix/coupon-type-visibility-main-20261217`.

## Changes on this branch
- `server/utils/d1-coupon-page.ts`: `normalizeD1CouponLeg` now keeps persisted `prediction_type`, `pick` and `probability` as fallbacks when linked prediction enrichment is missing/incomplete; recognizes `DC` and `DOUBLE_CHANCE`.
- `src/lib/coupon-display.ts`: adds a shared, tested `formatCouponSelection` for 1X2, DOUBLE_CHANCE/DC, and GOALS labels.
- `src/routes/_authenticated/kupony.tsx`: saved coupon cards show the selected market/pick in a dedicated high-contrast “Wybrany typ” block; uses stored leg type as fallback.
- `server/utils/d1-coupon-page.test.ts`: verifies persisted GOALS and DC market, selection and probability are retained.
- `src/lib/coupon-display.test.ts`: verifies visible label formatting for 1X2, DOUBLE_CHANCE, legacy DC, Over 2.5 and BTTS.

## Moneyball invariants unchanged
- Coupon threshold remains strictly greater than 65%, not 75%.
- EV threshold remains at least +3%.
- Fresh confirmed prematch odds and European eligible future fixtures remain required.
- Fixed virtual stake remains €5.
- MAIN one leg; MEGA three distinct matches; JACKPOT existing 2.80–3.00 target rules remain unchanged.
- No real bets. This UI/read-normalization change does not modify production coupons, odds, stakes, settlements or bankroll rows.
- API-Football keeps its existing app tasks; FootyNomad + ESPN keep their separate result-provider responsibilities.

## Validation status
- CI/deploy has not yet been run on this branch at checkpoint creation. Do not mark the UI fix released until PR CI and production Cloudflare deployment pass.
- After deployment, Android visual smoke test is still required: reopen Kupony and confirm every saved leg clearly shows e.g. `X2 · podwójna szansa`, `Over 2.5`, or `1 · wynik 1X2`.

## D1 migration status — separate workstream
- Last fully verified provider-odds import batch: cumulative 140,000 / 219,022 rows.
- The next resumable provider-odds batch workflow (run #50168029485 on `ops/d1-migration-provider-odds`) was observed in progress, at the `Import the provider-odds batch` step. Its source-count verification, foreign-key check and cursor update had not yet been observed as complete at this checkpoint.
- Do not claim 160,000 rows or final odds import completion without that run's successful verification output.
- Supabase is not shut down. Production cutover and full user-data migration are not complete; keep Supabase available for source-of-truth/rollback until all D1 datasets, authentication, every app route, owner-scoped writes, Android smoke tests and rollback are verified.

## Next
1. Validate this branch with Moneyball CI and Cloudflare preview.
2. Merge only after all checks pass; then verify the exact main commit's Cloudflare production deploy.
3. Continue the D1 provider-odds import from the verified stored cursor; verify all remaining batches, exact source counts and foreign keys before marking the odds dataset complete.
4. Continue remaining Supabase route/auth cutover work only after the datasets are verified.
