# MONEYBALL coupon eligibility source-metadata fix — checkpoint
Date: 2026-12-17 (Europe/Brussels)

## User-observed production failure
The Android scan completed, but automatic generation stopped while creating MEGA:
`MATCH_NOT_ELIGIBLE` for match `c6c45eb0-7f01-4040-b6d8-b1b53b9322ff`.
The Kupony screen showed 18 approved types. This is a count of approved predictions/selections, not necessarily 18 distinct fixtures. A separate demo coupon and its -€5 balance are not proof that an automatic coupon was saved.

## Root cause found in code
The browser had full match metadata and classified API-Football UEFA/cup matches with `isEligibleEuropeanMatch`, which uses the `source === "api-football"` branch and API-Football competition scope.
The authoritative write endpoint `server/routes/api/d1/coupons.post.ts` fetched matches with a hand-written SELECT that omitted both `source` and `external_id`. The same validator then received a row with no provider source and fell back to the domestic-league-only branch. UEFA/cup fixtures visible as eligible in the browser could therefore be rejected by D1 as `MATCH_NOT_ELIGIBLE`.
This is the best-supported code-level explanation for the screenshot's failure; the specific match's D1 row has not yet been queried independently.

## Changes on this branch
Branch: `fix/preserve-api-football-coupon-source-20261217`
Base commit: `7b3f2ad751b2a95f710c5543a59b63f6605baff5`

1. Added `D1_COUPON_MATCH_VALIDATION_COLUMNS` in `server/utils/d1-coupons.ts`, including `source` and `external_id`. The authoritative coupon endpoint now uses this shared column projection.
2. Added an explicit `match_reason` to `MATCH_NOT_ELIGIBLE` responses: European competition/team scope, missing/invalid kickoff, not today in Brussels, kickoff not future, finished/cancelled, or live.
3. `src/lib/d1-api.ts` now surfaces that reason to the client.
4. D1 coupon writes now enforce minimum expected value +3%, in addition to the existing probability/evidence and fresh confirmed odds checks.
5. The manual Kupony candidate list now applies the same EV +3% filter as the automatic generator.
6. Automatic generation now reports MAIN, MEGA and JACKPOT outcomes separately, reports prediction count and unique fixture count, and does not hide a successful MAIN if a later MEGA/JACKPOT attempt fails.
7. The scan success handler invalidates/refetches coupon data whenever any automatic coupon was created, even if a later coupon type was skipped or rejected.

## Rules kept unchanged
- Virtual/paper coupons only; never place real bets.
- Probability strictly greater than 65%.
- Expected value at least +3%.
- Fresh confirmed pre-match odds from an available bookmaker; retain immutable first confirmed odds.
- European eligible men's match, kickoff on today's Brussels date and still in the future; no live/finished fixture.
- MAIN = 1 leg; MEGA = 3 different matches; JACKPOT = 1–20 legs with combined odds 2.80–3.00.
- €5 stake per coupon.
- No repeated match across coupons created in the day's automatic batch; do not reuse fixtures in active pending coupons.
- Never lower thresholds or force a weak coupon when the eligible pool is insufficient.

## Regression coverage added
- Test that the shared D1 match projection includes `source` and `external_id`.
- Test that an API-Football UEFA fixture is eligible with its provider source and rejected if that source metadata is stripped.
- Existing domain tests already cover API-Football senior cup and international eligibility, +3% EV helper, distinct-fixture MEGA construction, and JACKPOT 2.80–3.00 selection.

## Verification status at checkpoint
The code changes are committed to the branch, but the branch CI has not yet been checked in this checkpoint. Do not claim the fix is production-ready until:
1. PR CI passes tests, TypeScript, build and Wrangler dry-run.
2. PR is merged to main.
3. Cloudflare deployment succeeds and all four production D1 databases/eight migrations are verified.
4. A fresh Android scan confirms actual automatic coupon writes and the per-type outcome report.
5. Verify the saved coupons in D1/app: exact type, actual leg count, combined odds, fixed €5 stake and matching bankroll ledger transaction.

## User device / constraints
- User uses Android only.
- API-Football Pro key is stored in browser localStorage on that phone; never ask for or expose it, and do not move it to the repository or a server secret.
- Do not use TinyFish.
- Cloudflare Workers + D1 are canonical production; do not describe Vercel as canonical.
- Latest production before this branch: commit `7b3f2ad751b2a95f710c5543a59b63f6605baff5`, main CI and Cloudflare deploy both SUCCESS.

## Next actions for the next chat
1. Inspect branch diff and the latest branch HEAD.
2. Run/inspect branch PR CI; fix any failures before merge.
3. Merge only when CI is green; verify exact Cloudflare deploy and 4 D1 databases/8 migrations.
4. Ask the user to run one fresh Android scan after deployment, then inspect the per-type outcomes and verify actual saved coupons. Do not make them repeat a scan before deployment.
