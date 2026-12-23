# MONEYBALL GLOBAL — odds, coupon generation and Android handoff
Date: 2026-12-23 (Europe/Brussels)

## Purpose
Continue GLOBAL match-analysis, exact bookmaker-price verification, and coupon generation from this checkpoint. The user works from an Android phone only. The API-Football key is stored locally in the user's phone browser. Never ask for it in chat, copy it into GitHub, or expose it in logs.


## Latest verified checkpoint — PR #521 deployed to production (23 Dec 2026)

Current `main` commit: `45f554fb6cd1805b9357f98944ba36a66ebbd468`
https://github.com/damianwalus3-jpg/moneyball-global/commit/45f554fb6cd1805b9357f98944ba36a66ebbd468

PR #521: **fix(global): show exact fresh bookmaker odds and EV in forecast cards**
https://github.com/damianwalus3-jpg/moneyball-global/pull/521
Merged 2026-12-23 17:52:44 UTC (18:52:44 Brussels).

### What #521 corrected
- Before #521, the server already imported bookmaker odds in GLOBAL, mapped them to exact canonical fixtures and market selections, and saved `decision_quote_*` snapshots. But the Mecze page forcibly hid all GLOBAL price/EV fields because `global_analysis_only=true`, showed `ANALIZA · BEZ KURSU`, and the GLOBAL empty-state/help text falsely said that odds were not fetched.
- The GLOBAL forecast card now displays a fresh exact-market/selection quote and raw-model EV when the scan actually saved one. It separately shows the estimated gross return for the fixed €5 virtual stake.
- The card keeps a research-only GLOBAL label. Raw P/EV shown here is informational, not calibrated coupon EV and not an approved bet.
- The page refuses to show a GLOBAL current price unless it has an immutable `decision_quote_id`, exact market + selection match, named provider and bookmaker, valid prematch unsuspended odds, capture/poll/price timestamps, and a currently fresh snapshot. The shared `isFreshConfirmedProviderQuote` validation is reapplied at display time.
- A missing, stale or mismatched quote is shown as missing; historical `predictions.odds` is never substituted as a current GLOBAL decision quote.
- EUROPA's existing fresh-quote and historic-quote presentation is preserved and covered by tests.
- Corrected GLOBAL copy and scan report pagination display so UI says GLOBAL odds are fetched, rather than “odds skipped”.

Important diagnostic clarification:
- The shared `selectProviderQuoteForMinimumExpectedValue` already returns the highest-EV valid fresh quote even when no quote clears +3%, so the scan distinguishes “fresh exact quote exists but EV below +3%” from “no valid fresh exact quote”. No server odds-import or EV threshold was weakened in #521.
- #521 fixes the display/visibility mismatch; it does not change model eligibility, coupon write gates, or settlement.

### Verification and production deploy
- Exact latest PR #521 head `d49172f30172f3577985ea6c86a6f83390515446`: CI run 51399167397 SUCCESS.
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51399167397
  Vitest: **97/97 test files, 1,186/1,186 tests PASS**, including 8 new quote-presentation tests. TypeScript, build and Wrangler binding dry run passed.
- Post-merge main CI run 51399597969 SUCCESS on exact main SHA `45f554fb...`.
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51399597969
- Post-merge Cloudflare deploy run 51399598072 SUCCESS on exact main SHA `45f554fb...`.
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51399598072
- Deployed Worker version: `014dcfa8-62e4-484f-aed9-e7cf470f8d8c`.
- Post-deploy live `/api/d1/health`: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; main, predictions_a, predictions_b and odds databases all ready, **17/17 migrations**, no missing tables.
  https://moneyball-global.damianwalus3.workers.dev/api/d1/health

### Current acceptance state
- **G4 operational fresh prematch odds audit: PASS.** Latest source-aware audit run 51394718969: 1,435 fresh quote rows, 17/17 eligible GLOBAL fixtures, 10 bookmakers including Betano, 133 complete same-provider/bookmaker 1X2 triplets, zero freshness/bookmaker/market/timestamp/suspension rejection counters.
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51394718969
- **Public-archive research benchmark / G3 promotion: BLOCKED.** Run 51394718978 evaluated 14,563 public OpenFootball fixtures from 2025 onward using chronological 60/20/20 split. Validation/holdout Brier and log loss are better than baseline, but untouched holdout top-label ECE is 0.03873 vs baseline 0.00702; difference 0.03171 exceeds allowed +0.03. Report gate is `BLOCKED_MODEL_OR_SAMPLE`. Historical prematch market comparison sample remains zero. This public dataset is research-only and cannot count as owner-verified G3 or settlement history.
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51394718978
- **Owner-verified GLOBAL G3: NOT PASSED.** Need at least 60 qualifying owner-verified API-Football history fixtures and source-aware chronological validation with adequate validation/holdout sample sizes. The user's 17:58 scan predates PR #514 and had 0 history queries, 98 teams pending. Public OpenFootball/shared archive rows do not count.
- **G6 dual-source result/coupon settlement: NOT PASSED.** Needs a real authenticated end-to-end result confirmation and coupon-leg settlement, preserving EUROPA/GLOBAL separation.
- `GLOBAL_COUPON_GENERATION_ENABLED=false` remains deliberate. The server independently returns `GLOBAL_MODEL_VALIDATION_GATE_CLOSED` for GLOBAL coupon-write requests until G3, G4 and G6 pass. Do not remove the flag or weaken the probability/EV/freshness/history/dual-source gates.

### Provider cooldown — exact next scan time
The live production health snapshot after #521 deploy reports the shared API-Football results-sync cooldown until `2026-12-23T19:00:46.000Z`, which is **20:00:46 on 23 December 2026 in Europe/Brussels (CET)**.
- While this cooldown is active, `runD1DailyScan("global")` deliberately uses the independent FootyNomad fixture fallback and submits no API-Football fixture, odds or history requests.
- Therefore, do not run the required owner-history/odds acceptance scan before **20:00:46 Brussels time**. The cooldown is not to be bypassed. Recheck the app's cooldown state before scanning.
- This is a shared Worker-side cooldown; if it is cleared early, use the actual fresh cooldown state, not the timestamp in this checkpoint.

### Exact next Android action
The assistant cannot access the user's Android browser localStorage or authenticated Moneyball session. Keep the paid API-Football key on the phone and never send it in chat.
1. After the cooldown has expired, open the production Moneyball app on the phone and go to `/mecze`.
2. Select **Global · Beta**, not Europa.
3. Confirm the local key indicator is **ZAPISANY**.
4. Keep **Uzupełnij brakującą historię z API-Football** checked.
5. Press **Uruchom Global Beta + historię** once. If a persisted GLOBAL odds cursor is shown, use **Kontynuuj kursy GLOBAL** instead. Respect any new minute/day quota block; do not repeatedly restart.
6. Send a screenshot of the completed scan report only (never the key). The new UI now reports model markets, fresh quote count for exact market/selection, markets with no fresh quote, raw EV >= +3% and < +3%, total fresh bookmaker quote rows, odds page pagination and API-Football history query/cache/pending/quota diagnostics.

### Assistant work after that scan
- Confirm the post-#514/#521 scan ran through API-Football (not fallback), with completed odds pagination and history queries >0 or cache hits.
- Review exact-market/selection quote coverage for each model market; distinguish no fresh price from fresh price with EV below +3%.
- Re-run the read-only G4 production audit against the new rows if quote data changed.
- Check actual owner-verified history row counts and execute G3 only when sufficient authentic data is present; public archive rows do not substitute.
- Improve/validate chronological holdout calibration as required by the blocked public benchmark, without tuning on the untouched holdout or relaxing promotion thresholds.
- Complete G6 with real dual-source confirmation and coupon reconciliation before enabling GLOBAL writes.
- Keep GLOBAL and EUROPA model/prediction/coupon/settlement namespaces isolated.


Repository: `damianwalus3-jpg/moneyball-global`
Production branch: `main`
Main commit at checkpoint: `12e7076792b4d2d18d0302c1e217881e828a54e6` (PR #515)
Production Worker: https://moneyball-global.damianwalus3.workers.dev


## Final code rollout — PR #518 (23 Dec 2026)

Latest code commit on production `main`: `8b695e8e4771ec14876a991a4fa79f51d03ec558`.
https://github.com/damianwalus3-jpg/moneyball-global/commit/8b695e8e4771ec14876a991a4fa79f51d03ec558

PR #518: `fix(odds): treat Betano as a Belgian bookmaker alternative`
https://github.com/damianwalus3-jpg/moneyball-global/pull/518
Merged 2026-12-23 17:35:20 UTC (18:35:20 Brussels).

- `bookmakerPreferenceTier` now classifies Betano as a named Belgian alternative (tier 1), alongside Unibet, Ladbrokes, Circus and betFIRST; Bwin stays tier 0.
- Added regression test: Belgian-licensed Betano outranks generic fallback Pinnacle in the bookmaker tier comparator.
- The coupon selector still chooses the highest qualifying EV across all fresh named bookmakers first. This change only affects bookmaker tier comparison / tie-breaks and diagnostic tier classification. No EV, probability, freshness or coupon limits changed.
- Official Belgian Gaming Commission F1+ register identifies `betanosports.be`: https://data.gamingcommission.be/licenses/FAPLUS/latest/table.html?lang=e

Verification on PR #518 exact head:
- PR CI run 51395381179: SUCCESS; provider odds validation file 12/12 tests PASS, including the Betano regression; full PR CI passed.
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51395381179
- Post-merge main CI run 51396049499: SUCCESS; all 96 test files passed, 1,178 tests passed, including 12/12 provider odds validation tests.
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51396049499
- Post-merge Cloudflare deploy run 51396049304: SUCCESS; migrations applied to all four production D1 databases, Worker built/deployed, read-only SQL smoke tests passed, and all four D1 databases verified 17/17 with no missing tables.
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51396049304
- Cloudflare Worker version ID: `e6a3d6b4-2dac-4fa1-988d-cf805e693cd9`.
- Live production health after this deploy: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; main, predictions_a, predictions_b and odds each ready 17/17, no missing tables.
  https://moneyball-global.damianwalus3.workers.dev/api/d1/health


## Deployed code repair — PR #514
PR #514: https://github.com/damianwalus3-jpg/moneyball-global/pull/514
Commit: https://github.com/damianwalus3-jpg/moneyball-global/commit/1023f521552198827d9b16ec11ab325124e954f6
Merged 2026-12-23 17:18:51 UTC (18:18:51 Brussels).

Changes:
- GLOBAL's optional browser team-history supplement no longer blocks starting a safe coupon preflight attempt. Every individual forecast must still pass its own same-country verified-history requirements and server-side candidate checks. EUROPA behaviour was not changed.
- GLOBAL scan diagnostics separately report model markets, fresh quote for exact model market/selection, markets without fresh selection quotes, raw EV >= +3% and < +3%, and total imported quote rows.
- API-Football daily quota parsing uses documented response headers as fallback to `/status` JSON. Missing quota metadata is reported as unverified provider status (not a false RATE_LIMIT). RATE_LIMIT only means a verified exhausted daily/minute quota; inactive subscription is PLAN_ACCESS.
- Added regression tests for optional-history preflight, quota error classification and daily-header fallback.
- `GLOBAL_COUPON_GENERATION_ENABLED=false` remains deliberate. The server independently blocks GLOBAL coupon writes while G3/G4/G6 are not all accepted.

Verification on exact PR #514 main SHA:
- CI 51392595704 SUCCESS: tests, TypeScript, build, Cron, Wrangler dry run.
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51392595704
- Cloudflare deploy 51392595548 SUCCESS: migrations, tests, type-check, Worker build/deploy and read-only SQL smoke tests.
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51392595548
- Live health after deployment: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; main, predictions_a, predictions_b and odds D1 databases ready at 17/17 migrations, no missing tables.
  https://moneyball-global.damianwalus3.workers.dev/api/d1/health

## PR #515 — current main documentation
PR #515 merged as `12e7076792b4d2d18d0302c1e217881e828a54e6`:
https://github.com/damianwalus3-jpg/moneyball-global/pull/515
This records the #514 production verification and outstanding gates.

## User's last Android GLOBAL Beta scan — source evidence
Screenshots show scan time 2026-12-23 17:58 Brussels, scope GLOBAL Beta, local API-Football key status ZAPISANY, optional history checkbox selected. This scan predates the #514 deployment at 18:18:51 Brussels.

Values shown:
- API-Football fixtures: 59 total; 19 pre-match; 40 started/finished or otherwise not pre-match.
- Model forecasts/markets: 98; created 0, updated 98.
- API-Football bulk odds pagination: 10/10 pages.
- Imported/mapped quote rows: 1,435.
- Provider quote events returned: 90; canonical fixture matches by ID: 47; accepted bookmakers: 10.
- One individual fallback fixture probe: attempted 1, returned 0, empty 1. This one empty fallback probe does not negate completed bulk pagination.
- Team-history supplement: 0 requests; 98 pending; history_complete=false. The old client reported RATE_LIMIT although quota metadata was unavailable/unknown. #514 corrects quota classification and header fallback.
- Shared GLOBAL archive diagnostic: 17 countries; 520 team lookups; 375 rows added to D1; 116 existing results used. This is public/shared research data, not API-Football owner-verified result history for G3. Threshold displayed for model input: >=4 verified matches per team and 55% coverage. In that scan 7 fixtures had model history and 12 did not.

Correct interpretation:
- 1,435 is imported quote rows, not 1,435 selected picks with valid same-market prices.
- The 47 matches are canonical fixture matches among 90 provider odds events, not 47 of the 59 fixture rows. Do not claim 52/59 unmatched.
- Coupon qualification needs a fresh confirmed quote for the exact fixture + market + selection, not simply any quote in that match.
- This 17:58 scan is pre-#514 and cannot verify its new history quota diagnostics.

## G4 — production odds audit PASS (read-only)
Workflow: **Moneyball GLOBAL production prematch odds G4 audit**
Run 51394252768: SUCCESS (read-only query on production `moneyball-provider-odds-db` and source-aware validation).
https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51394252768
Artifact report: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51394252768/artifacts/17686839899

Audit generated 2026-12-23 17:27:08 UTC (18:27:08 Brussels):
- raw joined quote rows: 3,106;
- GLOBAL-scope quote rows in query: 1,932;
- eligible GLOBAL scheduled fixtures today: 17;
- fresh valid quote rows today: 1,435;
- fresh GLOBAL fixtures: 17/17;
- fresh bookmakers: 10;
- provider fixture IDs: 17;
- complete 1X2 fixture/provider/bookmaker triplets: 133;
- fixtures with a complete 1X2 triplet: 17/17;
- all timestamp, bookmaker, market mapping, prematch and suspension rejection counters: 0;
- 1,671 rows were outside GLOBAL/today query scope, not freshness failures.
- gate: `PASS`.

Meaning and limitation:
- G4 has passed its operational point-in-time freshness/coverage gate on the production quotes.
- It is not a profitability claim and does not by itself prove every one of the 98 model selections has a quote or EV >= +3%. Each candidate still needs the exact same fixture+market+selection snapshot and calibrated probability/EV checks.
- Full 1X2 triplets exist for all 17 currently eligible GLOBAL fixtures across provider/bookmaker pairs. The model may also select double-chance or goals; the post-#514 scan must expose exact per-market/selection coverage.
- G4 can be repeated after a new scan if quote data changes or to refresh the point-in-time proof.

## Latest G4 production audit — PASS (23 Dec 2026 18:29 Brussels)

A second, newer read-only production G4 audit was executed after the PR #514 deployment:
- Workflow run: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51394718969
- Artifact: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51394718969/artifacts/17688223181
- Exact audited source: production `provider_odds JOIN matches` in the dedicated ODDS D1 database.
- Audit gate: `PASS`.
- raw joined quote rows: 3,106; GLOBAL-scope query rows: 1,932.
- eligible scheduled GLOBAL fixtures today: 17.
- fresh valid quote rows today: 1,435; fresh fixtures: 17/17; provider fixture IDs: 17.
- fresh bookmakers: 10 — 1xBet, Bet365, BetVictor, Betano, Betfair, Dafabet, Marathonbet, Pinnacle, SBO, William Hill.
- complete same-fixture/provider/bookmaker 1X2 triplets: 133; fixtures with at least one complete triplet: 17/17.
- Every rejection counter for missing provider/fixture/bookmaker, excluded provider, invalid odds/market, non-prematch, suspended, missing/stale/future capture, provider poll and price timestamps, and other invalid/old quotes: 0.
- 1,671 rows were correctly outside the GLOBAL/today query scope.
- Freshness: six hours; all three capture/poll/price timestamp dimensions are required (OddsPapi price timestamp follows its documented non-future provider-price rule).
- This newer audit confirms the prior G4 PASS; it is a point-in-time operational availability check, not a profitability claim and not proof that every model market/selection has a quote.

## Coupon quote integrity — do not weaken
The scan records an immutable first confirmed quote for audit and separately captures the decision-quote snapshot. Preflight and server writer use the exact same-scan decision quote only when it passes:
- exact canonical fixture, market and selection;
- provider + named bookmaker;
- prematch, unsuspended state;
- valid price, capture, provider-poll and price timestamps;
- freshness no older than six hours;
- calibrated probability >65%;
- standard MAIN/MEGA EV >= +3%; MAIN also requires odds >=1.40;
- JACKPOT calibrated probability >=75%, EV >=+5%, AKO 2.80–3.00;
- TADZIA: three distinct fixtures and EV >=+5% per leg;
- scope, fixture de-duplication, same-day and owner rules.
The server repeats validation before writing. It does not silently query another price or replace the scan's decision quote after analysis. Missing/stale exact quote means rejection, not substitution.

## Latest public archive chronological benchmark — research only, promotion BLOCKED

Run 51394718978 completed successfully and uploaded:
https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51394718978/artifacts/17687059511

The read-only extraction evaluated 14,563 unique public OpenFootball fixtures from 2025 onward, split chronologically 60/20/20:
- Development: 8,737 targets, 6,094 evaluated; model accuracy 47.55%, Brier 0.62350, log loss 1.03854, top-label ECE 0.01188.
- Validation: 2,913 targets, 2,667 evaluated; model accuracy 49.79%, Brier 0.61126, log loss 1.01962, top-label ECE 0.02595. Baseline Brier 0.63595, log loss 1.05351, ECE 0.02479.
- Untouched holdout: 2,913 targets, 2,872 evaluated; model accuracy 52.37%, Brier 0.59649, log loss 0.99806, top-label ECE 0.03873. Baseline Brier 0.62756, log loss 1.04141, ECE 0.00702.
- The holdout model ECE exceeds baseline by approximately 0.03171, just beyond the promotion allowance of +0.03. Therefore the report correctly returns `BLOCKED_MODEL_OR_SAMPLE` / `BLOCKED_MODEL_OR_EVALUATION_SAMPLE`. Do not promote the calibration/model on this report.
- Historical prematch market comparison sample remains zero (`NO_MATCHED_HISTORICAL_PREMATCH_SNAPSHOTS`).
- Source is public OpenFootball only, not owner-verified API-Football history and not settlement-eligible.

Interpretation: predictive Brier/log-loss/accuracy are better than the transparent baseline in validation and holdout, but the holdout calibration gate narrowly fails. This research result does not satisfy owner-verified G3 and cannot be used for coupon activation or settlement. Next model work should improve chronological holdout calibration on genuinely separated data, not relax the gate.

## Outstanding acceptance gates
1. **Post-#514 Android scan:** pending. The 17:58 screenshot predates deployment. Required to verify the new per-market diagnostics and API-Football team-history quota header fallback.
2. **Owner-verified GLOBAL G3:** not passed. The previous scan had zero API-Football history calls; public OpenFootball/shared archive rows do not count as owner-verified settlement history. Use the source-aware chronological benchmark only after sufficient authentic API-Football owner history is saved (current plan requires at least 60 owner-history fixtures and adequate validation/holdout samples).
3. **G4:** PASS for the point-in-time audit above. Recheck exact model market/selection coverage and EV with the next scan; rerun read-only audit if quote data changes.
4. **G6 settlement:** not passed. Requires authenticated end-to-end verified result and coupon-leg settlement, respecting dual-source confirmation and GLOBAL/EUROPA separation.
5. **GLOBAL coupon writes:** remain disabled until G3, G4 and G6 independently pass. Do not toggle the flag, forge production coupons, lower EV/probability/freshness thresholds or settle using public archive data.

## Exact next action on Android
1. Open production app `/mecze`.
2. Select **Global · Beta**, not EUROPA.
3. Confirm API-Football key still shows **ZAPISANY** locally. Do not paste the key anywhere.
4. Keep optional history checkbox selected for this controlled acceptance scan.
5. Run one **Uruchom Global Beta + historię** scan. If UI says continue a saved GLOBAL odds cursor, continue that cursor. Obey actual daily/minute quota messages; do not repeatedly restart or bypass cooldown.
6. Send only the completed scan report screenshot (never the key). Inspect exact fresh market/selection coverage, no-fresh-selection count, raw EV split, pagination, matched fixture IDs, bookmaker count and history requests/cache/pending/quota diagnostics.

## Assistant next steps after that screenshot
- Inspect #514 post-deploy scan diagnostics; distinguish total rows from exact model market-selection quotes.
- If a market still lacks an exact fresh quote, diagnose its provider fixture ID, market/selection mapping, bookmaker and timestamps; preserve all safety/freshness gates.
- Check authenticated API-Football owner-history rows and run G3 only when sufficient authentic data exists. The public-archive benchmark is research-only, not the owner-verified G3 gate.
- G4 has a fresh PASS; rerun it after the next scan if needed to verify the updated production quote rows.
- Keep GLOBAL write-disabled until G3/G4/G6 all pass, then complete G6 with real dual-source verified settlement before enabling production coupon generation.
- Preserve EUROPA behaviour and namespace throughout.

## Honest status
PR #514 is merged, CI-green and deployed; PR #515 records that verification. Production D1 schemas are healthy at 17/17 migrations. G4 operational odds audit now PASSES: 1,435 fresh rows, 17/17 eligible GLOBAL fixtures covered, 10 bookmakers and 133 complete 1X2 provider/bookmaker triplets. This does not yet prove exact quote/EV for all model predictions or pass G3/G6. The uploaded scan predates #514, so a new Android GLOBAL scan is still required to verify its improved market-level and quota diagnostics. GLOBAL coupon generation remains intentionally blocked; no claim is made that coupon writing is production-approved.
