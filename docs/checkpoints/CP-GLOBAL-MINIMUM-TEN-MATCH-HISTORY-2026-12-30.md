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

- Implementation and tests are on this branch; PR CI, Cloudflare Preview, merge, main CI and production deployment are pending.
- A real authenticated GLOBAL scan from the user's Android browser is still needed after deployment to measure actual 10/10 availability in live fixtures. Aggregate archive row counts or a completed API transport batch do not prove every team has ten eligible results.

## Provider reference

API-Football official v3 documentation:
- https://www.api-football.com/documentation-v3
- The fixtures endpoint documents the `last` query parameter and team-specific fixture lookup. The integration uses a bounded `last=99` request, not 99 calls.

