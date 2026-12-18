# MONEYBALL — coupon dashboard and accuracy UI checkpoint

Date: 2026-12-18 (Europe/Brussels)

## Current change
- Repository: `damianwalus3-jpg/moneyball-global`
- Production branch: `main`
- Feature branch: `ui/coupon-analytics-history-20261218-v3`
- Pull request: https://github.com/damianwalus3-jpg/moneyball-global/pull/252
- Checkpoint commit: pending final checkpoint update.
- Feature branch is based on latest main commit `0b85a98eff2e9f22ff5b9fc6914ca44ffc5f85e7`; compare reports ahead 10, behind 0.
- Latest API-Football HTTP 429/shared-egress diagnostic improvements from main are preserved.

## UI and prediction control-pool work implemented on the feature branch
1. Main dashboard now prioritizes saved coupon totals, decisive settlements, accuracy and active coupons. Daily match / forecast counts and bankroll remain visible in a compact secondary row.
2. Coupon results are grouped by MAIN, MEGA and JACKPOT; legacy EXTRA is included in MEGA. TEST and unknown historical coupon types remain separately classified as OTHER.
3. Full Statistics page now loads the authenticated D1 coupon list, displays overall coupon-hit rate and individual MAIN / MEGA / JACKPOT cards, plus a six-month monthly hit-rate trend.
4. Coupon history adds a type filter on top of existing Brussels date and status filters; the current yesterday-first default is preserved.
5. The shared coupon analytics helper deduplicates by coupon ID. Coupon accuracy is wins / (wins + losses); pending, void and cancelled are excluded from the denominator.
6. Added a distinct control pool for accepted predictions (verdict=`WYBRANY`) that have never appeared in any `coupon_legs` row. It records total, verified wins/losses, pending and void outcomes, plus win rate overall and separately for 1X2, Double Chance and goals markets.
7. Corrected a pre-existing statistics bug: the previous approved-unselected win/loss numbers were calculated by subtracting selected results from all predictions, which could accidentally include rejected predictions. The new aggregation subtracts coupon-included results only from the accepted (`WYBRANY`) population.
8. Any prediction ID that was ever added to a coupon remains in the selected group, including legs belonging to a coupon later cancelled or voided. A verified result is required for a control-pool win/loss; voids never enter the hit-rate denominator.
6. Financial performance is shown only when the required stored stake and payout data are present. Missing historic values remain unavailable; no default stake or fake zero payout is inserted.

## Files
- `src/lib/coupon-analytics.ts`
- `src/lib/coupon-analytics.test.ts`
- `server/utils/selection-analytics.ts`
- `server/utils/selection-analytics.test.ts`
- `server/routes/api/d1/statistics.get.ts`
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
- Local isolated strict TypeScript compilation of the prediction control-pool helper passed.
- Six isolated control-pool assertions passed: accepted-only filtering, verified-result win-rate denominator, no-settlement state, defensive subtraction, per-market breakdown and separate void accounting.
- The actual D1 aggregate and per-market SQL shapes were also executed against a local SQLite fixture containing accepted, rejected, pending, verified win/loss and void rows; the accepted-unselected counts and market breakdown matched the expected results.
- The earlier coupon analytics checks remain as recorded below; full application Vitest / TypeScript / build and authenticated mobile checks are still unverified.
- Full application Vitest / TypeScript / build and authenticated mobile checks remain unverified. Do not merge or claim production deployment until the repository CI and Cloudflare Worker deployment are confirmed.
- The older temporary PR #249 was closed without merging; use PR #250 only.

## Next verification
1. Check PR #250 and its Actions checks when GitHub Actions capacity is available.
2. Run full `bun run test`, `bunx tsc --noEmit`, and `bun run build` through the repository CI.
3. Only after green validation, merge to main and confirm the existing Cloudflare Worker deployment.
4. Verify on Android that the main panel, Statistics, type/date/status filters and all historic coupon details render correctly with the owner’s signed-in D1 data.


## Final merge and CI verification — 2026-12-18

- PR #252 merged to `main`: https://github.com/damianwalus3-jpg/moneyball-global/pull/252
- Merge commit: `37cdbd1f91e860451cda8222fec215c73c2fa154`.
- Feature PR head passed Moneyball CI run `50240393767`: SUCCESS.
- Passed: repository test suite, Deno shared/Edge checks, TypeScript, production build, generated Cloudflare Cron verification and Wrangler Worker binding dry-run.
- The CI workflow is validation-only; it does not itself execute `wrangler deploy`. The available GitHub connector in this session exposes no Cloudflare deployment action/credentials.
- Public Worker verification did not establish the running release: unauthenticated access to the private statistics route returns `login_required`. No signed-in Android session was available for a production visual smoke test.
- Therefore: source changes are merged and CI-validated; **Cloudflare production deployment and authenticated Android display remain unconfirmed**. Do not claim the new interface is live until the Worker version is independently checked in Cloudflare or through an authenticated app session.
- Next mobile verification: open the existing Moneyball app on Android, sign in, open `/statystyki`, and confirm the “Pula kontrolna · poza kuponami” section and the per-market table. If missing, collect the displayed app version / error for the deployment-path check.
