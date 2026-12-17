# Automatic coupon generation checkpoint — 2026-12-17

## User-confirmed coupon rules
- Probability threshold: **65%** (the code's existing comparison is strictly greater than 65; values equal to 65 do not qualify).
- MAIN: one best eligible selection, prioritizing highest model probability.
- MEGA: exactly three distinct fixtures selected from the best eligible probabilities.
- JACKPOT: best eligible combination targeting combined odds 2.80–3.00, target 2.90; leg count is selected automatically.
- Virtual stake: €5 per coupon.
- Scope: today's eligible European senior fixtures only; only model-approved picks with fresh, confirmed bookmaker odds; frozen first-confirmed odds; no fabricated odds, no stale prices, no real-money placement.
- Coupon settlement: automatic next-day/result-driven reconciliation with win/loss/void history and payout/bankroll accounting. Only verified final scores may settle.

## Implementation on branch
- PR #156: https://github.com/damianwalus3-jpg/moneyball-global/pull/156
- Scan completion triggers automatic generation from predictions tied to that scan.
- MAIN, MEGA and JACKPOT are written through the existing atomic D1 coupon + €5 virtual bankroll ledger endpoint.
- Stable per-scan idempotency request IDs prevent duplicate coupon writes on refresh/retry.
- MEGA uses three different match IDs; JACKPOT searches the configured 2.80–3.00 range.
- Generator continues to enforce model evidence, European fixture eligibility, today's kickoff, approved verdict, fresh confirmed odds and no duplicate match within a coupon.
- No artificial picks are created when candidates are insufficient.

## Threshold correction
- `src/lib/domain.ts` already defines `CANDIDATE_MIN_PROBABILITY = 65`; scan and candidate gates use that constant.
- Corrected stale human-readable 75% validation text to 65%.
- Threshold is strictly >65% in current predicate; do not silently change to >=65%.

## Verification status
- PR #156 CI run #50060299055 was running at checkpoint creation; validate job had reached Deno installation. Do not claim CI, merge, or deployment success until rechecked.
- After CI passes: merge PR, verify Cloudflare deployment, then inspect authenticated Kupony page and confirm coupon count, legs, frozen odds and €5 ledger transactions.
- Automatic results sync is a separate follow-up: D1-native scheduled sync exists, but live health must be checked for first successful `automatic_results_sync`; a green deploy alone is not proof of actual settlement.
- Current production result-source requirements: confirm exact fixture identity and final status/scores from independent sources; conflicts or missing scores remain pending. D1 coupon reconciliation must be idempotent and write payout/ledger exactly once.
