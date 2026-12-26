# CP-GLOBAL-G3-FREE-ODDSPAPI-DISCOVERY-2026-12-26

## Purpose
Correct the free OddsPapi G3 historical market import without weakening the evidence gate or touching EUROPA.

## Confirmed production state before this branch
- Free-plan monthly discovery quota exhausted; OddsPapi scheduler safely defers until 2027-01-01T00:00:00Z.
- G3: 1,757 eligible targets; 60 quote rows / 20 triplets were linked to only 2 target matches. Validation 0/30, untouched holdout 2/30.
- G4: last successful production audit showed 28 upcoming GLOBAL fixtures with fresh complete 1X2 prices.
- G6: no official GLOBAL coupons, no dual-source verified coupon results, no production settlements. Production cutover remains false.

## Code changes on this branch
1. Finished fixtures are discovered by tournament + `statusId=2`, never by `hasOdds=true` or current bookmaker filters.
2. Historical 1X2 reconstruction uses the last active outcome prices strictly before kickoff, <=14 days, with <=1h spread. Inactive/missing active flag and kickoff-time/post-kickoff rows are rejected.
3. All account-enabled bookies are retained, ranked globally before Belgian fallback, split into groups of three per history request.
4. Each historical step is hard-capped at 18 provider calls; bookmaker child cursor is persisted after each completed call and safely resumed in next scheduled slot.
5. The documented `RATE_LIMITED` nested `retryMs` is parsed; only transient rate-limits are retried. Monthly exhaustion is not retried.
6. Free-plan discovery is protected by one tournament lookup per four-hour interval. This is at most 186 `/fixtures` lookups per 31-day month plus two billable initialization catalogue calls, below the effective 225-call ceiling after a 10% reserve.
7. UI exposes next discovery time and exact bookmaker/history request progress; a manual tap runs only one bounded step.
8. Manual CSV UI no longer presents unrelated Footiqo competitions as a route to pass G3. Official public free directory does not list the dominant G3 target leagues (Libya, Ethiopia, Morocco, Thailand, Iran, Mauritania); only exact fixture matches and compliant manual exports may be imported.

## Protected rules
- Keep exact country, competition, home/away ordering, kickoff matching, actual price timestamps, and immutable rows.
- Never synthesize timestamps, closing semantics, or match links.
- Never weaken 30/30 validation/holdout sample thresholds.
- Do not turn on GLOBAL coupon generation, alter probability/EV thresholds, create fake coupons, or count unverified settlements.
- EUROPA unchanged.

## Current branch and verification
- Branch: `fix/global-free-g3-archive-discovery-20261226`
- Base: latest main at `abdba6c4ecc74f61741fa53d3d1b2af9769a67f6`
- Exact head must receive full CI, review, merge, post-merge CI and Cloudflare deploy before production behavior changes.
- No PR, CI, merge or deployment is yet confirmed in this checkpoint.
