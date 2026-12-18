# MONEYBALL — coupon dashboard and accuracy UI checkpoint

Date: 2026-12-18 (Europe/Brussels)

## Current change
- Repository: `damianwalus3-jpg/moneyball-global`
- Production branch: `main`
- Feature branch: `ui/coupon-analytics-history-20261218-v2`
- Pull request: https://github.com/damianwalus3-jpg/moneyball-global/pull/250
- Feature head at checkpoint creation: `be688a1d2dbd64a75293ac5a3aa0230607e56813`
- Feature branch is based on latest main commit `3fc4127d9579cc637830dd918fe58d4490a0e504`; compare reports ahead 5, behind 0 before the final two UI-only follow-up commits.

## UI work implemented on the feature branch
1. Main dashboard now prioritizes saved coupon totals, decisive settlements, accuracy and active coupons. Daily match / forecast counts and bankroll remain visible in a compact secondary row.
2. Coupon results are grouped by MAIN, MEGA and JACKPOT; legacy EXTRA is included in MEGA. TEST and unknown historical coupon types remain separately classified as OTHER.
3. Full Statistics page now loads the authenticated D1 coupon list, displays overall coupon-hit rate and individual MAIN / MEGA / JACKPOT cards, plus a six-month monthly hit-rate trend.
4. Coupon history adds a type filter on top of existing Brussels date and status filters; the current yesterday-first default is preserved.
5. The shared analytics helper deduplicates by coupon ID. Coupon accuracy is wins / (wins + losses); pending, void and cancelled are excluded from the denominator.
6. Financial performance is shown only when the required stored stake and payout data are present. Missing historic values remain unavailable; no default stake or fake zero payout is inserted.

## Files
- `src/lib/coupon-analytics.ts`
- `src/lib/coupon-analytics.test.ts`
- `src/routes/_authenticated/panel.tsx`
- `src/routes/_authenticated/statystyki.tsx`
- `src/routes/_authenticated/kupony.tsx`

## Safety boundaries
- UI and read-only analytics only. No D1 schema/migration, Supabase cutover, production data writes, bankroll mutation, prediction model, coupon generation, coupon eligibility gates, odds locking, settlement logic, API key, or provider changes.
- The latest main-branch API-Football diagnostics change is retained.
- Existing historical coupon rows are neither deleted nor rewritten.
- Production remains Cloudflare Worker. Do not treat the Vercel build-rate-limit status as the production deployment status.

## Verification
- Feature PR #250 currently open; not merged.
- GitHub Actions workflow runs for the feature head were not returned by the Actions API. The only commit status returned was Vercel failure `build-rate-limit`; this is not a successful CI result and does not prove a Cloudflare production deploy.
- Local isolated TypeScript compilation of the coupon analytics helper passed.
- Seven local logic assertions passed: ID deduplication, EXTRA-to-MEGA mapping, separation of TEST, decisive-only hit-rate denominator, net/ROI calculation, missing payout suppression, and monthly Europe/Brussels grouping.
- Full application Vitest / TypeScript / build and authenticated mobile checks remain unverified. Do not merge or claim production deployment until the repository CI and Cloudflare Worker deployment are confirmed.
- The older temporary PR #249 was closed without merging; use PR #250 only.

## Next verification
1. Check PR #250 and its Actions checks when GitHub Actions capacity is available.
2. Run full `bun run test`, `bunx tsc --noEmit`, and `bun run build` through the repository CI.
3. Only after green validation, merge to main and confirm the existing Cloudflare Worker deployment.
4. Verify on Android that the main panel, Statistics, type/date/status filters and all historic coupon details render correctly with the owner’s signed-in D1 data.
