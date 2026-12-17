# MONEYBALL automatic virtual coupons — merged implementation status

Date: 2026-12-17

## Merged changes
- PR #157 merged: https://github.com/damianwalus3-jpg/moneyball-global/pull/157
- Merge commit: `0474634bf5b61874a8024eea19c9c7d080c831eb`
- The PR #157 head was validated by Moneyball CI run #1987: SUCCESS. The run completed the full test suite, TypeScript check, production build and Wrangler Worker dry-run.
- PR #158 merged: https://github.com/damianwalus3-jpg/moneyball-global/pull/158
- Merge commit: `1c8b7f2fc0838178333b21fadc8374377f0af3f8`
- PR #158 makes daily generation retry-safe after partial writes: MAIN/MEGA/JACKPOT are tracked independently; matches already used by today's auto coupons are reserved; each coupon type has a deterministic per-day idempotency request ID.
- The retry-safety follow-up was reviewed statically and is present on main. No CI workflow run was returned for its merge commit; do not claim a fresh CI pass for PR #158.

## Current coupon rules
- Probability strictly greater than 65%.
- EV at least +3%.
- Fresh confirmed pre-match bookmaker odds; first confirmed odds remain immutable.
- European eligible match, kickoff today in Europe/Brussels, not started.
- MAIN one selection; MEGA exactly three selections; JACKPOT uses the existing 2.80–3.00 AKO optimizer.
- Fixed €5 virtual stake per coupon.
- No repeated match between coupons generated on the same day or matches already used in pending coupons.
- Virtual records only; no real bets are placed.

## Important deployment distinction
- The repository CI workflow validates code, tests, type-checks, builds and runs Wrangler dry-run. It does not itself run `wrangler deploy`.
- Vercel status remains a build-rate-limit failure, but the application production host is Cloudflare Worker according to README. Vercel is not the canonical production deploy path.
- The GitHub connector available in this work session does not expose Cloudflare deployment credentials/actions. Therefore the merged code is on main, but production deployment and real mobile end-to-end D1 write have not been verified here.

## Next verification
1. Trigger the established Cloudflare Worker deployment from the existing Cloudflare deployment path.
2. Open the app on Android, run the daily scan and verify automatic MAIN/MEGA/JACKPOT writes in Kupony.
3. Confirm no same-day duplicate coupons, €5 stakes, immutable bookmaker odds and exact EV/probability thresholds.
