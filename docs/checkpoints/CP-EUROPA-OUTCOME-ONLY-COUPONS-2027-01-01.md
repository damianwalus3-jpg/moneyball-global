# CP — EUROPA outcome-only statistical coupons after quote gate — 2027-01-01

## User request and screenshot evidence

- User asked to stop fresh bookmaker prices from blocking the statistical coupon workflow.
- The Android screenshot supplied on 2027-01-01 shows 7 candidates before the odds/EV control, while the coupon groups shown below do not contain a saved coupon.
- The screenshot is a diagnostic snapshot only. It does not prove that all seven candidates passed the later match, history, model-evidence, calibration and duplicate checks.
- No user API key was requested or copied into this checkpoint.

## Relevant preceding repairs

- PR #884 / #885 repaired the EUROPA Worker resource path after HTTP 503 incidents: avoid D1 retry fan-out during overload, cache per-fixture Poisson inputs, persist provider payload/history chunks locally and replay them safely, and make EUROPA scans explicitly user-triggered rather than page-entry background scans.
- The current EUROPA scan is therefore manual-only. Opening the Matches page does not itself start an API-Football scan. The API-Football key remains in browser-local storage.
- The two Jan 1 incident checkpoints are:
  - `docs/checkpoints/CP_EUROPA_WORKER_RESOURCE_GUARD_2027-01-01.md`
  - `docs/checkpoints/CP_EUROPA_MANUAL_TRIGGER_AND_BOUNDED_HISTORY_2027-01-01.md`

## Implemented solution — PR #888

- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/888
- Merged to `main`: 2027-01-01 15:48:32 UTC.
- Merge commit: `8d435df508180e53a1f45f650c68d8227b3526f2`.
- Adds server-validated `outcomeOnly` mode restricted to `scanScope=europe`; GLOBAL and G6 bootstrap cannot use this mode.
- Replaces the old quote-waiting proposal queue with actual outcome-tracked statistical PAPER coupons:
  - Up to 3 MAIN singles and 2 three-leg MEGA tickets per Brussels day.
  - Selection is ranked by calibrated probability after the model/history requirements.
  - Only today's EUROPA fixtures enter this new outcome-only daily package.
  - Existing ordinary financial coupon generation runs separately and retains all current quote/EV rules.
- Statistical records use `source_class='PAPER'`, NULL odds, NULL stake, NULL potential return and NULL combined odds. Coupon legs carry NULL odds and `OUTCOME_ONLY_NO_PRICE`.
- The writer deliberately does not create bankroll stake/return transactions. PAPER coupons are excluded from wallet and official finance totals, and from the bulk cancel-and-rescan action.
- Verified-result settlement can mark PAPER coupons won/lost without calculating any odds-based payout.
- Coupon UI labels these records as statistical/no-stake and reports separate coupon win rate and leg hit rate.

## Candidate gates preserved

Before a pick can become a statistical PAPER coupon, the code still requires:
- Supported active EUROPA prediction/model and an eligible European fixture.
- Pending prediction, valid market/selection and a scheduled future fixture on the current Brussels day.
- Existing calibrated/model evidence and minimum history requirements (10 verified prior matches per team and model evidence/coverage requirements).
- Probability greater than 65% after calibration.
- No duplicate or already-reserved match/market selection.
- Only the quote/EV restriction is bypassed for the PAPER record. No synthetic price, EV, stake or payout is created.

The candidate helper permits the known provisional price/EV rejection states. A screenshot count of candidates before the quote/EV stage is not, by itself, the count that will be written: the later history, model evidence, calibration, fixture and duplicate checks still apply.

## Generator trigger — fresh quote count versus scan completion

- The EUROPA post-scan path invokes coupon generation when the odds-page scan is complete, even when `fresh_bookmaker_quotes=0`. The trigger helper returns true for `oddsComplete=true` without requiring a positive quote count.
- When odds pagination is explicitly incomplete and there are zero stored fresh quotes, generation waits for the remaining pages. This is a scan-completion safeguard, not a per-pick fresh-price requirement.
- If pagination is incomplete but already-saved fresh quotes exist, the existing generator may still make a safe attempt using those quotes; each financial coupon is still validated server-side.
- Existing `src/lib/daily-scan.test.ts` covers these cases: complete pagination with zero quotes permits generator invocation; incomplete pagination with zero quotes waits; incomplete pagination with fresh stored quotes permits an attempt. For EUROPA, the call marks browser team history as optional supplement, while every statistical candidate independently passes its stored history/model-evidence gate.

## Financial coupon policy remains unchanged

- Normal active coupons still require an exact, real, fresh and confirmed prematch quote for the fixture/market/selection, revalidated by the server.
- Normal EV minimum remains +3% (and stricter group-specific conditions remain unchanged).
- Existing MAIN minimum odds and other coupon-type rules remain unchanged.
- Normal virtual stake remains €5.
- No historical odds are relabelled as fresh; no price or EV is invented.
- GLOBAL/G3 is not changed by this EUROPA feature.

## Verified CI and deployment for this release

- PR-head Moneyball CI run `53160757561`: SUCCESS.
- Post-merge main Moneyball CI run `53161208094`: SUCCESS.
- Main validation job completed successfully, including:
  - 153 test files passed.
  - 1,812 tests passed.
  - Deno/Edge checks, TypeScript, app build, generated Cron handler check and Wrangler dry-run passed.
- Cloudflare deploy run `53161208084` (#2139): SUCCESS.
- Cloudflare Worker deployed at `https://moneyball-global.damianwalus3.workers.dev`.
- Deployed Worker Version ID: `93acf5f1-f45c-4369-9ad4-b25aa997f27f`.
- No migration was introduced by PR #888; the migration step in this deploy was skipped because no additive production D1 migration change was detected.
- A public read of `/api/d1/health` timed out during this verification. Do not treat the timeout as evidence that the endpoint or D1 is healthy or unhealthy.

## Not yet proven — authenticated Android acceptance

A green CI and successful Cloudflare deployment do not prove a user's authenticated browser workflow. No API-Football scan was initiated by this checkpoint and no real user's coupons or bankroll were touched.

After opening/reloading the deployed app on Android:
1. Sign in and open Matches.
2. Select EUROPA and start one manual scan. Do not paste the locally stored API-Football key into chat.
3. Allow the bounded history import and scan to complete; if a Worker request is interrupted, use the app's explicit replay/retry path rather than repeatedly fetching provider pages.
4. Confirm the scan is complete and automatic coupon generation reports its persisted IDs.
5. Open Coupons and verify any new `MONEYBALL AUTO EUROPA STATS` records are clearly labelled statistical/no-stake, have no odds or return, and contain the expected match legs.
6. Verify no PAPER coupon created a bankroll transaction. Confirm the separate statistical win-rate/leg hit-rate appears after verified results settle.
7. Confirm ordinary financial coupons still appear only when their exact current quotes and EV checks pass.

Do not mark the end-to-end feature fully accepted until the authenticated Android scan and D1 coupon/leg read-back are confirmed.
