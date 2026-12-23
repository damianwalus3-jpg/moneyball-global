# MONEYBALL GLOBAL — odds, coupon generation and Android handoff
Date: 2026-12-23 (Europe/Brussels)

## Purpose
Continue the repair of GLOBAL match analysis, exact bookmaker-price confirmation, and coupon generation from this checkpoint. The user works from an Android phone only. The API-Football key is stored locally in the user's phone browser and must never be requested in chat, copied into GitHub, or exposed in logs.

Repository: `damianwalus3-jpg/moneyball-global`
Production branch: `main`
Main commit at checkpoint: `1023f521552198827d9b16ec11ab325124e954f6`
Production Worker: https://moneyball-global.damianwalus3.workers.dev

## Current deployed repair — PR #514
PR #514: https://github.com/damianwalus3-jpg/moneyball-global/pull/514
Commit: https://github.com/damianwalus3-jpg/moneyball-global/commit/1023f521552198827d9b16ec11ab325124e954f6

Merged at 2026-12-23 17:18:51 UTC (18:18:51 Brussels). The user's screenshots show the previous scan at 17:58 Brussels, so those screenshots predate this deployment.

Changes in PR #514:
- GLOBAL's optional browser team-history supplement no longer blocks starting a safe coupon preflight attempt. Every individual forecast still has to pass its own same-country verified-history requirements and all server-side candidate checks. EUROPA behaviour was not changed.
- GLOBAL scan diagnostics now separately report:
  - model markets evaluated;
  - exact model market/selection with a fresh confirmed quote;
  - model markets without a fresh quote for that selection;
  - raw EV >= +3% and raw EV < +3%;
  - all imported quote rows (kept separate from exact market/selection coverage).
- API-Football daily quota parsing uses documented response headers as fallback to `/status` JSON. Missing quota metadata is reported as an unverified provider status, not falsely as a confirmed RATE_LIMIT. RATE_LIMIT is used only when daily/minute quota is verifiably exhausted; inactive subscription is PLAN_ACCESS.
- Added regression tests for optional-history preflight, quota error classification and daily-header fallback.
- `GLOBAL_COUPON_GENERATION_ENABLED=false` remains deliberate. The server independently rejects GLOBAL coupon-write requests while the G3/G4/G6 gates are closed.

Verification on the exact deployed main SHA:
- Moneyball CI run 51392595704: SUCCESS (tests, TypeScript, build, Cron verification, Wrangler dry run).
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51392595704
- Cloudflare deploy run 51392595548: SUCCESS (migrations, tests, type-check, Worker build/deploy, SQL smoke checks).
  https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51392595548
- Live production health after deploy: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; all four D1 databases (main, predictions_a, predictions_b, odds) ready at 17/17 migrations, no missing tables.
  https://moneyball-global.damianwalus3.workers.dev/api/d1/health

## User's last Android GLOBAL Beta scan — evidence, not post-fix acceptance
Scan time shown in screenshots: 2026-12-23 17:58 Brussels. Scope: GLOBAL Beta. API-Football key indicator: saved locally (ZAPISANY). History checkbox was selected.

Reported scan values:
- API-Football fixtures: 59 total; 19 pre-match; 40 started/finished or otherwise not pre-match.
- Model markets / forecasts: 98; created 0, updated 98.
- API-Football bulk odds pagination: 10/10 pages.
- Imported/mapped quote rows: 1,435.
- Provider quote events returned: 90; canonical fixture matches by ID: 47; accepted bookmakers: 10.
- One individual fallback fixture probe: attempted 1, returned 0, empty 1. This one empty fallback probe does not negate the completed bulk odds pagination.
- Team-history supplement: 0 requests; 98 pending; history_complete=false. The old client reported RATE_LIMIT even though quota metadata was unavailable/unknown. PR #514 corrects that classification and quota-header fallback.
- Shared GLOBAL archive diagnostic: 17 countries; 520 searched teams; 375 rows added to D1; 116 existing results used. Those archive rows are public/shared research data, not API-Football owner-verified result history for the G3 coupon gate. The displayed model history requirements were at least 4 verified results per team and 55% coverage. At that scan, 7 fixtures had model history and 12 did not.

Interpretation:
- 1,435 is the number of imported quote rows, not the number of valid selections with a fresh price.
- The 47 matches are matched canonical fixtures among 90 provider odds events, not 47 of the 59 fixture rows. Do not claim 52/59 unmatched.
- The decisive post-fix metric is fresh confirmed quote coverage for the exact model market and selection, e.g. 1X2/1, Double Chance/X2, or Goals/Over 2.5. A different price from the same match is not a valid quote for that selection.
- The screen's 17:58 scan was before PR #514's 18:18:51 Brussels deploy and cannot validate the new diagnostics.

## Coupon quote integrity — do not weaken
The scan records an immutable first confirmed quote for audit and separately captures the decision quote snapshot. Coupon preflight and the server writer use the exact same-scan decision quote only when all checks pass:
- exact canonical fixture, market and selection;
- provider + named bookmaker;
- prematch, unsuspended state;
- valid price, capture, provider-poll and price timestamps;
- freshness window no older than six hours;
- calibrated probability >65%;
- EV >= +3% for standard MAIN/MEGA; MAIN also requires odds >=1.40;
- JACKPOT: calibrated probability >=75%, EV >=+5%, AKO 2.80–3.00;
- TADZIA: three distinct fixtures and EV >=+5% per leg;
- existing scope, fixture de-duplication, same-day and owner rules.
The server repeats validation before writing. It does not silently query a different current price or replace the scan's decision quote after analysis. If the exact quote is absent/stale, the candidate must be rejected and the report should say why.

## Outstanding acceptance gates
1. **Post-PR514 Android scan:** not yet run. The screenshot evidence predates the deployment.
2. **Owner-verified GLOBAL G3:** not passed. The previous scan had zero API-Football history calls; public OpenFootball/shared archive rows do not count as owner-verified settlement history. Use the source-aware chronological benchmark only after enough authentic API-Football owner history is saved (current benchmark plan requires at least 60 owner-history fixtures and adequate validation/holdout samples).
3. **Live production G4:** not yet re-audited after the Android scan. It must prove fresh, current prematch quotes on eligible GLOBAL fixtures and exact canonical IDs, market + selection, recognised bookmakers and all timestamps. Total imported quote rows are not sufficient.
4. **G6 settlement:** not passed. Requires authenticated end-to-end verified result and coupon-leg settlement, respecting dual-source confirmation and GLOBAL/EUROPA separation.
5. **GLOBAL coupon writes:** remain disabled until G3, G4 and G6 independently pass. Do not toggle the flag, forge test coupons in production, lower EV/probability/freshness thresholds or settle using public archive data.

## Exact next action on Android
After the PR #514 deployment:
1. Open the production app's `/mecze` page.
2. Select **Global · Beta** (do not switch to EUROPA).
3. Confirm API-Football key still shows **ZAPISANY** locally. Do not paste the key anywhere.
4. Keep the optional history checkbox selected for this controlled acceptance scan.
5. Start one **Uruchom Global Beta + historię** scan. If the app says to continue a saved odds cursor, continue that saved GLOBAL cursor. Obey any actual daily/minute quota message; do not repeatedly restart or bypass cooldown.
6. Send a screenshot of the completed scan report only (never the key). The new report should show exact markets-with-fresh-quotes / model-markets, markets without fresh selection quotes, raw EV split, pagination, matched fixture IDs, bookmaker count, and history request / cache / pending / quota diagnostics.

## Assistant next steps after that screenshot
- Read the post-PR514 scan output and distinguish bulk imported rows from exact model market-selection quotes.
- Re-run the dedicated read-only production G4 audit against the newly saved quote rows. Diagnose any missing/invalid quotes by fixture ID, market, selection, bookmaker and timestamps without weakening filters.
- If the account quota is still reported as unknown, inspect the post-fix quota diagnostic and stop; do not repeatedly hit the API or call it RATE_LIMIT without evidence.
- Check owner-verified history rows and run G3 only when sufficient authentic data is present.
- Keep GLOBAL write-disabled until all gates pass, then complete G6 on authentic verified data before enabling production coupon generation.
- Preserve EUROPA behaviour and namespace throughout.

## Current honest status
PR #514's code repair is merged, CI-green and deployed to production. All four D1 schemas are healthy. The uploaded scan is pre-deployment evidence; it does not yet prove that the corrected exact-market quote coverage or history quota parsing works on a new scan. GLOBAL coupon generation is therefore **not yet production-approved** and no claim is made that coupons now generate successfully. The immediate next proof is one post-deployment Android GLOBAL scan.
