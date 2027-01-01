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
