# CP — Fix independent API-Football forecast visibility and persistence
Date: 2026-12-19 (Europe/Brussels)

## Confirmed root causes
1. The browser transport filtered API-Football `/predictions?fixture=...` calls to fixture IDs present in the bookmaker `/odds` response. Official API-Football documentation says predictions are built from Poisson, team-statistics comparisons, recent matches and players, and bookmaker odds are not used in those predictions. A fixture with no returned odds should still receive an independent provider forecast.
2. The previous implementation only attached the provider forecast inside a Moneyball prediction's `data_coverage`. That made forecast visibility depend on the existence/update path of a Moneyball prediction row. Existing unpriced duplicate picks could be skipped, leaving no place for the independent forecast to be displayed.
3. API-Football documents HTTP 204 as a valid no-content response for predictions. The shared provider transport previously classified 204 as an invalid response.

## Changes in this branch
- Query forecasts for all eligible upcoming API-Football fixtures, independent of bookmaker odds. Calls remain quota-bounded: maximum 8 new fixtures per scan, confirmed daily/minute quota checks, minimum request interval, 24-hour browser cache.
- Treat HTTP 204 as a valid empty response and record it as `no_data`, rather than treating it as a transport failure.
- Add migration `0015_api_football_forecasts.sql`, creating an owner/match/source-scoped forecast table in the main D1 and all other D1 shards.
- Persist provider snapshots against their matched fixture in the independent table, including an explicit `available` or `no_data` status. Upserts only replace a stored snapshot when the new capture timestamp is later.
- Return independent provider forecasts from the matches endpoint and display them on fixture cards even if Moneyball has no qualifying prediction row.
- Keep the previous `data_coverage` attachment for backwards compatibility, but it is no longer the persistence or display dependency.
- Update health checks and production/preview migration gates from 14 to 15 migrations; the deploy workflow applies the new migration to all four production D1 databases before deploying the Worker.
- Add regression tests for predictions returned when the odds endpoint returns no bookmaker rows, and for HTTP 204 no-data responses.

## Unchanged safety/model rules
- API-Football is a second opinion only. Its probabilities are not blended with the Moneyball Poisson model and cannot change the approved pick, bookmaker quote, EV, coupon thresholds or coupon legs.
- Existing frozen bookmaker odds and prior Moneyball decisions remain unchanged.
- No historical accuracy or profitability claim is made by this code change.

## Required live verification
The API key is stored only in the user's browser local storage and is not available to the server or GitHub. After the branch passes CI and the migration/deployment succeeds, one authenticated scan in the Moneyball app must be run from the browser. The scan response must show requests made or cache hits; the match page must show an API-Football Pro forecast (or explicit no-data) on at least one upcoming fixture; and the persisted table must return the same fixture row. Until those checks happen, do not claim a real forecast has been confirmed.
