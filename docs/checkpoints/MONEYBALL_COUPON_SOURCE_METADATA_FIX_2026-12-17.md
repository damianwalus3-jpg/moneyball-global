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

## Verification — completed deployment
- PR #167: https://github.com/damianwalus3-jpg/moneyball-global/pull/167
- PR #167 merged squash to main.
- Main merge commit: `26abb83e8e894ce6d6ff7ff2c9abee18409d00e4`.
- PR CI run #50074389041: SUCCESS — tests, Supabase Edge type-check, TypeScript, build and Wrangler dry-run.
- Main CI run #50074674682: SUCCESS.
- Cloudflare deploy run #50074674558: SUCCESS.
- Deploy applied migrations on all four production D1 databases and verified all four databases/eight migrations: SUCCESS.
- Canonical production is now running commit `26abb83e8e894ce6d6ff7ff2c9abee18409d00e4`.
- A separate Vercel commit status reports deployment rate-limited for 24 hours. This is not the canonical production target and does not invalidate the successful Cloudflare Worker deployment.

## End-to-end status — still needs user scan
The code fix is deployed, but actual automatic coupon generation after a fresh scan is NOT YET verified. The user's previous scan happened before this fix. After deployment, run one fresh Android scan and inspect the new per-type outcomes (MAIN / MEGA / JACKPOT; candidate count and unique-match count). Then verify saved coupons: exact type, number of legs, combined odds, fixed €5 stake and matching bankroll ledger transaction. Do not call the end-to-end feature complete until this is confirmed.

## User device / constraints
- User uses Android only.
- API-Football Pro key is stored in browser localStorage on that phone; never ask for or expose it, and do not move it to the repository or a server secret.
- Do not use TinyFish.
- Cloudflare Workers + D1 are canonical production; do not describe Vercel as canonical.
- Latest production now: commit `26abb83e8e894ce6d6ff7ff2c9abee18409d00e4`, main CI and Cloudflare deploy both SUCCESS.

## Next actions for the next chat
1. Deployment is complete; do NOT repeat PR #167 or its code changes.
2. Ask the user to run one fresh Android daily Europe scan (after this deployment).
3. Inspect the new outcome report in the scan toast/screen. It should show outcomes independently for MAIN, MEGA and JACKPOT, prediction count and unique fixture count, including server `match_reason` if a candidate is rejected.
4. Verify the coupons displayed under Kupony. Confirm automated names beginning `MONEYBALL AUTO MAIN`, `MONEYBALL AUTO MEGA`, `MONEYBALL AUTO JACKPOT`; verify legs (1, 3, 1–20), combined odds, €5 stake and bankroll transaction entries.
5. If any type remains skipped, use the per-type reason and unique fixture count to diagnose the next issue. Do not lower thresholds or create a forced coupon.

## Follow-up correction — PR #168
- PR #168: https://github.com/damianwalus3-jpg/moneyball-global/pull/168
- Fix: stale validation copy said probability above 75%, while actual configured rule is strictly above 65%. Corrected copy to 65% and added regression test. No threshold logic changed.
- PR validation run #50075459831: SUCCESS.
- PR #168 merged to main as commit `cfc4aaaea88b8f07b924a0286356110ba14bef3e`.
- Main CI run #50075652842: currently in progress at last checkpoint; geographic/source tests completed; full test suite running.
- Cloudflare deploy run #50075652866: currently in progress at last checkpoint; migrations on all four production D1 databases completed successfully; remaining tests, build, deploy and D1 verification pending.
- Do not claim PR #168's deployment complete until both workflows finish successfully.


## Final deployment verification — PR #168 (2026-12-17, Europe/Brussels)
- The earlier attempt of Cloudflare deploy run #50075652866 was cancelled during TypeScript; rerun attempt 2 completed successfully.
- Workflow run #50075652866, attempt 2: SUCCESS.
- Deploy job #154383985040: SUCCESS.
- All steps verified SUCCESS: additive migrations on all four production D1 databases; geographic Europe helper; Supabase Edge Functions type-check; tests; API-Football egress relay syntax; TypeScript; Cloudflare Worker build; Cloudflare deployment; final verification of all four production D1 databases and eight migrations.
- Deployed commit: `cfc4aaaea88b8f07b924a0286356110ba14bef3e`.
- Main CI run #50075652842: SUCCESS (previously confirmed).
- Canonical Cloudflare production is now confirmed deployed at the PR #168 commit. The old 75% validation message is corrected to 65%; the actual rule remains strictly above 65%.

## Current handoff state — 2026-12-17
- Latest main code commit: `cfc4aaaea88b8f07b924a0286356110ba14bef3e` (PR #168).
- Latest checkpoint-only commit before this update: `0db5a81c30eeecce368509ff228ed2e3930e6d21`.
- Cloudflare deploy: run #50075652866, attempt 2, job #154383985040 — SUCCESS; four production D1 databases and eight migrations verified.
- The automatic coupon generator is NOT yet end-to-end verified after PR #167/#168. No claim is made that MAIN/MEGA/JACKPOT were saved in production.
- Immediate next step: user runs a fresh Europe daily scan from the Android app (API-Football Pro key remains in that phone browser's localStorage). Then inspect per-type generator report and Kupony page; verify saved auto coupon names, legs, combined odds, €5 stake, and matching bankroll entries.
- Never ask the user to paste or reveal the API key. Do not move it to repository/server secrets. Do not use TinyFish.
- Do not repeat already merged PRs #157–#168 or reimplement their fixes. Continue from current main and inspect current source before making changes.
- Preserve all coupon rules: probability strictly >65%; EV >=+3%; fresh confirmed pre-match odds from any available bookmaker; MAIN 1 leg; MEGA exactly 3 distinct matches; JACKPOT 1–20 legs with combined odds 2.80–3.00; €5 virtual stake; Europe only; kickoff today in Brussels and still future; no live/finished matches; no duplicate fixtures across same-day automatic batch or active coupons. Never lower thresholds or force weak coupons.
- Production stack: Cloudflare Workers + four D1 databases. Vercel is not canonical. User works Android-only. Virtual/paper coupons only; never place real bets.
- When reporting progress, distinguish merged code, successful deployment, and verified end-to-end production behavior. Do not mark the generator complete until a real post-deployment scan and persisted coupons/ledger are verified.
