# MONEYBALL GLOBAL — odds, coupon generation and Android handoff
Date: 2026-12-23 (Europe/Brussels)

## Purpose
Continue GLOBAL match-analysis, exact bookmaker-price verification, and coupon generation from this checkpoint. The user works from an Android phone only. The API-Football key is stored locally in the user's phone browser. Never ask for it in chat, copy it into GitHub, or expose it in logs.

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
