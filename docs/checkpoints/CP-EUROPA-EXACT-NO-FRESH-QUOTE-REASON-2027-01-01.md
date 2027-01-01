# CP — EUROPA exact NO_FRESH_QUOTE reason alignment — 2027-01-01

## User-visible evidence

The latest Android screenshots show a retained EUROPA prediction with model P 78.3%, no confirmed pre-match odds, and the message that a historical exact-market/selection observation will be checked. The generator still reports no saved coupons/legs.

The scanner source `server/routes/api/d1/scan/run.post.ts` stores the exact `NO_FRESH_QUOTE` rejection string as:

`Brak potwierdzonego kursu przedmeczowego dla dokładnego rynku i selekcji.`

## Confirmed mismatch

The retryable candidate allow-list used by `isCouponCandidateForFreshQuote` and the authoritative server check `isEligibleCouponPredictionForFreshQuote` did not contain the exact scanner-produced string. The previous PR #896 added the near-match `...dla tego rynku i selekcji.`, but that is not the text actually persisted by the scanner.

The EUROPA quote-free fallback already exists:
- It builds standard MAIN single-leg, and complete MEGA/JACKPOT/TADZIA statistical groups from calibrated model candidates.
- It writes only `PAPER` / `outcomeOnly` coupons.
- Those records have no bookmaker odds, EV, stake, potential return, or bankroll entry.
- JACKPOT still requires three distinct legs with calibrated P >=80%; all candidates retain >65% calibrated P and the verified history/evidence gates.

The exact reason mismatch prevents a NO_FRESH_QUOTE row stored as `ODRZUCONY` from reaching that quote-free fallback.

## Changes in this branch

- Introduce one exported `EUROPEAN_MISSING_QUOTE_REJECTION_REASONS` set in `src/lib/domain.ts`.
- Include the exact production scanner text above, while preserving legacy exact-message variants.
- Derive the broader retryable coupon allow-list from that shared missing-quote set plus the two existing EV retry messages.
- Make `src/lib/coupon-proposal-policy.ts` reuse the same shared missing-quote set instead of maintaining a second divergent list.
- Add regressions proving the exact scanner-produced reason is retryable on the browser and server boundaries and preserved as a waiting-for-quote proposal.
- Unrelated rejection reasons and EV-below-threshold statuses remain ineligible for "waiting for price" proposal handling.

## Guardrails unchanged

No changes to P>65%, 10/10 team history, 55% evidence coverage, calibration, confirmed prematch source verification, duplicate/fixture reservation, MAIN odds 1.40 / EV +3%, financial JACKPOT / TADZIA thresholds, cash stake, payout or wallet accounting. GLOBAL untouched.

## Verification to record

- Exact PR CI: all unit tests, TypeScript, app and Worker builds, Cron validation, Wrangler dry-run.
- Production Cloudflare Worker deploy.
- Authenticated Android rerun must confirm a nonzero PAPER coupon ID and exact persisted legs on D1 read-back for the quote-free case. Do not mark the user's account fixed until coupon ID and legs are actually read back.

## Final merge and production release — 2027-01-01

- PR #897 merged: https://github.com/damianwalus3-jpg/moneyball-global/pull/897
- Merge commit: `1e1b1ed8442eefb362c0ade25dd6883e08df284e`.
- Exact-head PR CI run #4937 succeeded: 157/157 test files and 1,853/1,853 tests; TypeScript, app build, Cron validation and Wrangler dry-run all passed.
- Post-merge main CI run #4938 succeeded with the same test and build gates.
- Production Cloudflare deploy run #2158 succeeded.
- Published Worker version ID: `8f5a8a5b-b86d-4f9d-bfb6-af7ef956485e`.
- No schema migration was required; deployment skipped schema/index verification steps as designed for a code-only change.
- The coupon page query returns all owner-scoped coupons; the UI's clean-history filter is by creation date and coupon type, not source_class. PAPER coupons in MAIN/MEGA/JACKPOT/TADZIA are rendered with `BEZ KURSU · BEZ STAWKI`, no AKO, no gross/net return, and result-only settlement. Wallet finance helpers explicitly exclude PAPER.
- The remaining acceptance test is authenticated Android generation plus coupon ID/leg read-back. Do not claim the specific user's coupon was saved before that check.
