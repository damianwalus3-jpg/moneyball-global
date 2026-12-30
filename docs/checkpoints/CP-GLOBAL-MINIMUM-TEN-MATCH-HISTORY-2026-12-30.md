# Checkpoint: GLOBAL minimum ten prior matches per team — 2026-12-30

## Goal

Stage 2 hardens Global Beta history coverage so the model creates no forecast unless both teams have at least ten eligible, verified, completed results before the target kickoff, with the existing minimum model-coverage threshold of 55%.

This does not guarantee every possible fixture can reach 10/10: newly promoted/newly formed teams, unsupported competitions and teams with fewer than ten eligible senior results remain blocked and visible in diagnostics. No missing result is fabricated.

## Defect found in main

- `GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES` was 4, although the product requirement is 10/10 per team.
- The explicit browser supplement used `/fixtures?team={id}&last=17`. Filtering returned items to approved competitions, valid results, same country, and pre-kickoff timestamps could leave a team below ten even when more eligible results were available within the provider's recent result window.
- GLOBAL short team-history cache entries were retained for twelve hours, meaning a short sample could remain in use after the scan filter/window was expanded.
- The scan UI described the old four-match floor in one empty-state message and did not clearly state the ten-match GLOBAL requirement.

## Changes on this branch

Branch: `feat/global-minimum-ten-match-history-20261230`

1. **Model gate** — `server/utils/d1-global-beta-analysis.ts`
   - Raises `GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES` from 4 to 10.
   - Leaves the existing 55% coverage requirement unchanged.
   - Forecasts are not created where either side has fewer than ten eligible results.

2. **API-Football supplement** — `src/lib/api-football-browser.ts`
   - Raises the per-team recent result request from `last=17` to `last=99`, the provider's documented maximum for the two-character `last` parameter.
   - This is still one history request per team, not 99 separate calls. The existing per-scan ceiling (up to 100), Pro pacing (500 ms between calls), and live minute/daily quota checks are unchanged.
   - Domestic clubs remain restricted to eligible results from their own country, including permitted senior domestic leagues/cups. Generic World/continental club targets remain restricted to the exact approved competition and season.
   - Only completed `FT/AET/PEN` results with valid scores, senior men's teams, eligible competition, and kickoff before the target are admitted.
   - Global browser cache is versioned from v4 to v5 to invalidate old 17-result samples.
   - A team sample below ten expires from local cache after six hours; a sample with at least ten remains cached for twelve hours. This prevents a permanently short cache while avoiding repeat provider calls on every screen refresh.

3. **UI transparency** — `src/routes/_authenticated/mecze.tsx`
   - GLOBAL scan descriptions now state the ten-match / 55% requirement, request cap of 99 results per team, up to 100 team requests per scan, and the quota controls.
   - The no-forecast message now correctly explains that ten prior results are required for each side.
   - Previously saved GLOBAL analysis-only forecasts below the new 10/10 + 55% floor remain in D1 for audit, but the current UI no longer presents them as active forecasts.

4. **Regression tests**
   - `src/lib/api-football-browser.test.ts`: updates GLOBAL history request assertions to `last=99`, checks v5 cache keys, and adds a regression test that re-fetches a short cached sample after the six-hour TTL while reusing a qualified cached sample.
   - `server/utils/d1-global-beta-analysis.test.ts`: tests 10/10 acceptance, 9/10 rejection, 55% coverage and no forecast below the floor.

## Guardrails retained

- API key remains in browser-local storage; it is not copied into POST payloads, D1, source control, logs or chat.
- The API-Football request budget honours confirmed daily and minute quotas. No provider cooldown/429 bypass, key rotation or extra quota is introduced.
- Results after target kickoff, unverified/unfinished matches, youth, women's, reserve, wrong-country or wrong-tournament rows remain rejected.
- The shared Global archive (OpenFootball, CC BY public results and personal/non-commercial OpenMatchday archive) is still read with target kickoff cutoffs and source-specific provenance.
- No standings, inferred scores, synthetic xG, fake odds or placeholder results are added.
- EUROPA logic and its 10-match coupon gate are untouched.
- The separate G3 calibration benchmark retains its own four-match minimum for historical diagnostic sampling; the UI now labels it as distinct from the live GLOBAL Beta 10/10 forecast requirement.
- No live odds selection, bookmaker policy, EV/probability thresholds, G3/G4/G6 or coupon-writer settings are changed. GLOBAL remains analysis-only; coupon generation stays closed behind its existing production gates.

## Validation / release state

- **PR #815 merged and deployed:** `4b002b7c4b0d9205653277d4b3954b78649fd652`. It changed the live GLOBAL forecast gate to 10/10 + 55%, widened the browser team-history request to `last=99`, versioned the cache to v5 and updated the UI.
- **PR #816 merged:** `46ce1ba2c7b24ecc7e569327bd872ac3f0156121`. The public-archive Poisson and API-Football xG research backtests now use the same production minimum through `GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES`.
- **CI / deploy:** PR #815 CI succeeded (36/36); PR #816 CI succeeded (36/36); post-merge Main CI succeeded (36/36); Cloudflare production deploy for the stage-2 code succeeded (31/31); production health returned `ok=true`, with all four D1 databases ready, 36/36 migrations and no missing tables.
- **Independent production gates:** post-merge G4 and G6 audits both succeeded. GLOBAL coupon generation remains analysis-only / behind its existing G3-G4-G6 gates; this history change does not activate it.
- **Public-archive chronological benchmark after the threshold update:** 10,197 unique public archive fixtures; evaluated 3,431 development, 1,473 validation and 1,959 untouched holdout forecasts. Validation Brier/log-loss/ECE: 0.61198 / 1.01682 / 0.01841; baseline 0.62336 / 1.03478 / 0.02432. Holdout Brier/log-loss/ECE: 0.60125 / 1.00351 / 0.04186; baseline 0.61987 / 1.03345 / 0.01477. The predeclared validation/holdout Brier and log-loss thresholds were met; holdout ECE difference was about 0.0271, within the +0.03 ceiling. No matched historical prematch bookmaker triplets were available, so this report does not establish historical market EV, betting returns or coupon profitability. Public archive rows are not settlement-eligible.
- **API-Football xG research benchmark:** report confirms `team_history_min=10`, but found zero complete paired xG fixtures; xG model quality therefore remains unevaluated.
- **Live-device check remains outstanding:** a real authenticated GLOBAL scan from the user's Android browser is still needed to measure current fixtures' live 10/10 availability. A team with fewer than ten eligible senior results, or with unsupported/missing source coverage, correctly remains blocked. Aggregate archive row counts or a completed API transport batch do not prove every team has ten eligible results.

## Provider reference

API-Football official v3 documentation:
- https://www.api-football.com/documentation-v3
- The fixtures endpoint documents the `last` query parameter and team-specific fixture lookup. The integration uses a bounded `last=99` request, not 99 calls.

