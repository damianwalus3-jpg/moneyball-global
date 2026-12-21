# CP — recover provisional scan-time price rejections for fresh coupon quotes

Date: 2026-12-21 (Europe/Brussels)

## Production issue reported by the user

The daily package generator reported only 1 distinct eligible fixture when it needed 12 to complete 3 MAIN singles, 2 MEGA three-leg coupons and 1 JACKPOT with at least 3 legs.

Root cause confirmed in code:
- Scan persists otherwise valid model predictions as `ODRZUCONY` when the initial scan-time quote is missing or scan-time EV is below +3%.
- `isCouponCandidate` and the D1 coupon writer's `isEligibleCouponPrediction` required `verdict === WYBRANY`.
- Therefore the later coupon generator could not retry these price-only rejections with its independently fetched fresh provider quotes, despite the code comment saying a fresh Belgian quote could rescue them.
- Model/history/probability rejections must remain excluded.

## Change on this branch

Branch: `fix/allow-fresh-quote-rescue-20261221`

New explicit gates in `src/lib/domain.ts`:
- `isCouponCandidateForFreshQuote` allows only existing WYBRANY predictions plus ODRZUCONY predictions whose exact scan rejection is missing confirmed bookmaker odds or scan-time EV below +3%.
- `isEligibleCouponPredictionForFreshQuote` applies the same narrow exception at the authoritative server persistence boundary.
- The existing general `isCouponCandidate` and `isEligibleCouponPrediction` remain strict for other app workflows.

Integrations:
- `src/routes/_authenticated/mecze.tsx` now ranks calibrated candidates using the fresh-quote eligibility gate. The generator still applies effective P>65%, fixture uniqueness, daily package requirements and no-reuse rules.
- `server/routes/api/d1/coupons.post.ts` now allows only the same provisional price rejections to reach the independent fresh-quote, EV, calibration, JACKPOT and odds validation steps. It does not trust the client-side verdict.

Tests:
- Added cases for retrying missing-odds and scan-time EV rejections.
- Explicitly excludes P<=65 and insufficient-history rejections.
- Confirms existing strict helper remains unchanged.

## Preserved safety and selection rules

- Raw/model P must still be strictly >65% before calibration; effective P must also remain >65%.
- Standard EV is still >=+3%; TADZIA/JACKPOT EV is still >=+5%.
- Fresh confirmed prematch provider odds are required by the server.
- MAIN >=1.40; MEGA 3 legs per coupon; JACKPOT 3–20 legs and AKO 2.80–3.00.
- Europe senior men's fixtures, future kickoff, unique fixtures and no repeated matches remain enforced.
- No changes to the Poisson model, calibration formula, thresholds, stakes, existing coupons or bankroll.

## Release state

- Branch changes and unit tests prepared.
- Required CI, Cloudflare deploy and production D1 verification pending.
- No claim that all 12 candidates will exist on every date; if the actual model has fewer than 12 safe fixtures after fresh quote and calibrated EV checks, the generator must still refuse incomplete or weak coupons.

## Partial package generation (same branch, 2026-12-21)

The user also reported that the preflight all-or-nothing gate returned zero coupons when fewer than the full 12 distinct fixtures were available. The gate was removed.

The generator now processes each group independently, in priority order MAIN → MEGA → JACKPOT → TADZIA:
- MAIN writes every available qualifying single (up to the daily remaining limit).
- MEGA writes only complete three-leg coupons; if fewer complete coupons are available, it writes those and continues.
- JACKPOT is attempted only when at least 3 distinct legs pass effective P>=75%; the live endpoint still checks per-leg EV>=+5% and final AKO 2.80–3.00.
- TADZIA is attempted only if 3 additional distinct fixtures remain and all per-leg EV>=+5% checks pass.
- A group without a complete qualifying coupon is skipped; it no longer blocks later groups. Fixture-collision responses are treated as recoverable match-level rejections, while unknown/server-fatal errors still stop further writes.
- Retryable price/EV failures narrow the selected candidate, rebuild the batch, and reduce the target count if only fewer complete coupons remain.

Sequential partial batches are now idempotent and do not overwrite previous batches:
- The first batch for each day/type preserves the legacy request ID.
- Later batches use unique sequence slots while keeping distinct MAIN/MEGA/JACKPOT/TADZIA namespaces.
- `nameStartNumber` ensures continued names (e.g. MAIN #2 after an earlier MAIN #1).
- Server parsing validates the sequence offset; legacy callers default to #1.

Regression tests added for one available MAIN single, partial MEGA capacity, sequential request IDs, continuous numbering and invalid offsets.

## Current release state
- PR #385 Moneyball CI passed on the prior head (tests, Edge type-check, TypeScript, build, CRON and Wrangler dry-run); a final rerun is required after the last retry-classification tweak.
- Optional Vercel status fails because the free build-rate limit is exhausted; Vercel is not the production deployment target.
- Merge and Cloudflare production deploy confirmation pending.
- No eligibility thresholds, EV floors, odds requirements, leg counts, bankroll or stake have been relaxed.
