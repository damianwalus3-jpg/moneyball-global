# MONEYBALL automatic coupon generation checkpoint — 2026-12-17

## Scope
Implement automatic virtual coupon generation immediately after a successful authenticated daily scan on the D1-backed Matches page. The API-Football key remains in browser-local storage; it is not copied to the server, repository, or scheduled worker.

## Rules enforced
- Prediction probability strictly above 65% (existing canonical `isCouponCandidate` rule).
- Expected value at least +3%, calculated as (probability / 100 * decimal odds) - 1.
- Fresh, confirmed, pre-match bookmaker quote and immutable first-confirmed odds lock.
- European eligible senior men's match, kickoff today in Europe/Brussels, not started.
- Exclude matches already present in pending coupons and avoid reusing a match within the generated batch.
- Fixed virtual stake €5 per coupon.
- MAIN: one selection; MEGA: three selections; JACKPOT: combination selected by existing AKO 2.80–3.00 optimizer.
- Daily idempotency guard prevents creating a second MONEYBALL AUTO set on the same Brussels calendar day.
- No real bookmaker bet is ever placed.

## Implementation
- PR #157: https://github.com/damianwalus3-jpg/moneyball-global/pull/157
- Branch: `moneyball-auto-coupons-after-scan-20261217`
- Initial implementation commit: `47455113c153826d9a52269dcfbf770009d725fd`
- Daily duplicate guard: `f5004de2b5212ed09d095de4d56266abe5276ed3`
- Coupon type labels / daily idempotency feedback: `62445075b598fc7a6ed72603c4776bda31916674`
- Central EV gate: `7d6461c30087dfac2cb89107ba0bbe0f50583041`
- EV unit tests: `9a33a8d0534ac76006cf670a49f954c22967b9b1`
- Automatic generator uses tested EV gate: `d6df996a5634fadf2f5c7de8502fd993a84c5b69`

## Verification status — do not overstate
- GitHub PR remains open; it has not been merged.
- GitHub Actions workflow runs for the implementation commits were not returned.
- The available commit status reported Vercel FAILURE with target `https://vercel.com/walus?upgradeToPro=build-rate-limit`; this is an external build-rate-limit block, not a reported TypeScript/test failure.
- No successful production deployment or authenticated mobile end-to-end coupon write has been verified yet.
- Do not report the feature as completed until build/test checks pass and production behaviour is verified.

## Next steps
1. Retry/obtain a non-rate-limited build and run the complete test suite, including `domain.test.ts`.
2. Fix any compile/test failures found.
3. Merge PR #157 only after required checks pass.
4. Verify production from the user's Android browser: run today's scan, confirm MAIN/MEGA/JACKPOT eligibility counts, confirm coupons appear in Kupony, and confirm the fixed €5 virtual stake and stored odds.
