# CP — EUROPA historical quote coupon generation and history-budget repair — 2027-01-01

## User evidence

Android EUROPA report at approximately 18:05 Europe/Brussels:
- 39 eligible European fixtures returned in the daily list.
- 4/39 were still pre-match.
- 2 fixtures passed the per-team 10/10 history + 55% model coverage gate; 2 were blocked by one team below ten verified matches.
- 3 model picks were marked approved; 53 markets were rejected.
- Quote-tier counts reported Bwin 0, Belgian alternatives 55, other fallback 1.
- The user reported that the Coupons page had no coupon.
- The prior scan attempt with optional team-history import enabled had failed D1 with a 10-second resource-window overload. The same day's scan completed after the option was unchecked.

## Confirmed code defects and contributing causes

1. **Diagnostic / executable coupon-pool mismatch.** The per-type diagnostics called `assessFreshCouponDecisionCandidate(..., scope === "europe")`, enabling EUROPA's last-confirmed immutable pre-match observation. The actual `available(type)` candidate-pool builder omitted that final argument and therefore defaulted to the six-hour fresh-price policy. A prediction could consequently be counted as eligible in the report but be excluded from the actual coupon group as `NO_FRESH_DECISION_QUOTE`.
2. **Fresh odds pagination was a generator gate.** EUROPA only called the coupon generator when all new API-Football bookmaker pages were complete, or when the current scan reported a positive count of newly fetched quotes. This ignored valid immutable pre-match observations already stored in D1, contrary to the EUROPA requirement.
3. **Optional history import was enabled by default and too broad.** The Matches page initialized the EUROPA history checkbox as enabled. The browser then requested history for every eligible fixture in the day's list, including finished/live fixtures. The scan had 39 eligible fixtures but only four future pre-match fixtures, so this could multiply API requests and D1 writes unnecessarily.
4. **Old local generator fingerprints could suppress a retry.** A persisted same-day report stored a source fingerprint without a coupon-policy revision. A code fix with unchanged D1 input could therefore be treated as an already-attempted generation.

## Changes on this branch

- Added `assessCouponDecisionCandidateForScope` and use it in both the diagnostic counts and the executable coupon candidate pool. EUROPA enables last-confirmed immutable pre-match evidence; GLOBAL retains the original freshness policy.
- Added regression tests that prove a historical quote qualifies for EUROPA and remains blocked in GLOBAL. Existing MAIN 1.40, normal EV +3%, TADZIA +5%, and JACKPOT probability/EV rules remain unchanged.
- Removed complete-new-odds-pagination as a prerequisite for attempting EUROPA coupon generation. The page counters remain visible and resumable; every candidate still requires exact source/market/selection evidence, and the server coupon writer rechecks the immutable observation ID, source quote ID, odds, bookmaker, timestamps, prematch phase, suspension state, calibrated probability and EV before any financial write.
- Kept the previous GLOBAL readiness rule unchanged by scoping the new readiness behavior explicitly to EUROPA. GLOBAL G3/G4/G6 paths are not modified.
- Set the EUROPA optional API-Football team-history checkbox default to off. Shared D1 and the European archive remain the normal history sources. When the user explicitly enables the optional import, the browser now queries only future `NS` and same-day `TBD` fixtures; live, finished and postponed fixtures are skipped.
- Added an EUROPA-only generator revision to its saved-data fingerprint so a previous same-day failed/empty attempt cannot suppress re-evaluation after this fix. The GLOBAL fingerprint remains unchanged.
- Updated the explanatory text and report reason label to distinguish the last confirmed pre-match observation from a live bookmaker offer.

## Preserved controls

- No changes to the minimum ten verified matches per team or the 55% model evidence threshold.
- No changes to probability calibration or the >65% candidate threshold.
- MAIN remains one leg, minimum odds 1.40 and EV at least +3%.
- MEGA remains three distinct fixtures and EV at least +3%; the existing partial single fallback is not relabelled as a full MEGA.
- JACKPOT PRIME retains three distinct fixtures, calibrated probability at least 80% per leg, EV at least +5% and the existing combined-odds band.
- TADZIA retains three distinct fixtures and EV at least +5% per leg.
- No fabricated odds, EV, AKO, live availability, bankroll stake or payout. If only a historical price is available, the app must label it as the last confirmed pre-match price and warn that the bookmaker may have changed or withdrawn it.
- No changes to the GLOBAL betting flow.

## Files changed

- `src/lib/coupon-decision-odds.ts`
- `src/lib/coupon-decision-odds.test.ts`
- `src/routes/_authenticated/mecze.tsx`
- `src/lib/daily-scan.ts`
- `src/lib/daily-scan.test.ts`
- `src/lib/api-football-browser.ts`
- `src/lib/api-football-browser.test.ts`
- `server/utils/d1-scan-completion.ts`
- `server/utils/d1-scan-completion.test.ts`
- `server/routes/api/d1/scan/latest.get.ts`
- `server/routes/api/d1/coupon-evidence/refresh.post.ts`

## Verification still required

- Branch CI must pass unit tests, TypeScript, app build, Worker build, and Wrangler dry-run.
- Production Cloudflare Worker deployment must succeed before the fix is considered live.
- The user-specific Android acceptance remains pending. After deployment, reload the app and open Mecze/Kupony. Do not clear browser data or remove the locally stored API-Football key. The latest completed EUROPA scan should be re-evaluated by the new app bundle without needing to fetch another full set of bookmaker pages.
- A financial coupon is confirmed only after the generator report shows the eligible candidate, the saved coupon ID and its legs are read back from D1. A historical price is not proof that the bookmaker still offers that price live.
- Do not increase whole-project completion percentage based only on this repair.
