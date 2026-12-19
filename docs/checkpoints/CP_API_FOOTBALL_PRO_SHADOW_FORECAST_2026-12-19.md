# CP — API-Football Pro independent forecast shadow
Date: 2026-12-19 (Europe/Brussels)

## Why
The live Moneyball Poisson forecast uses verified historical scores and goal counts. It currently has no usable pre-match xG, shot, lineup or injury inputs in the D1 scan. An independent provider forecast can be recorded and later compared to Moneyball on identical settled fixtures before it is considered for any blend or veto.

## Official provider capabilities
API-Football documents `/predictions?fixture={id}` as using several algorithms including Poisson, team-stat comparisons, recent matches and players; bookmaker odds are not used in that provider prediction. The endpoint is updated hourly, and its recommended call frequency is once per hour for in-progress fixtures and once per day otherwise.
Source: https://www.api-football.com/documentation-v3

## Implemented shadow-only design
- Called only for an upcoming fixture which has bookmaker odds in the scan response.
- Uses fixture ID, not team-name matching.
- Maximum 8 new prediction calls per scan, additionally limited by known remaining daily and per-minute API quota.
- Reserves five daily calls and one per-minute call; if quota counters are unknown, no new shadow calls are made.
- Respects the existing 220 ms minimum interval between provider requests.
- Local browser cache per fixture for 24 hours to avoid repeated non-live predictions.
- The API key remains in browser local storage and is never added to the scan payload.
- Only a small allow-list of provider forecast fields is sent: winner, 1/X/2 percentages, win-or-draw, goal bands, advice, captured timestamp and fixture ID.
- The server validates and bounds these fields, maps them to the same API-Football fixture ID, and stores them inside each corresponding prediction's `data_coverage.api_football_pro_forecast`.
- UI shows the independent forecast separately from Moneyball and labels it as shadow-only.
- This forecast is **not blended** into the model, does not alter probability, EV, coupon thresholds, bookmaker odds, approval state or coupon generation.

## Planned evaluation
Once enough shadowed fixtures have settled, compare the provider's 1/X/2 probability distribution against the verified outcome and compare Moneyball's result on the same fixtures. Report coverage, sample count, hit rate, Brier and calibration by competition. Any blend/veto requires a chronological development/validation/untouched-holdout test and minimum sample sizes. No historical profitability claim can be made without historical bookmaker odds.

## Verification
- Browser transport unit tests cover quota budget, prediction parsing, caching and no duplicate provider request on a repeat scan.
- Full Moneyball CI, TypeScript, build and Cloudflare Worker dry-run pending on this branch.
