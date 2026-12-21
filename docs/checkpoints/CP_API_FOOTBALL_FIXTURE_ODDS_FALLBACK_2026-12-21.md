# CP — API-Football fixture-specific odds fallback — 2026-12-21

## Production evidence from Android scan

The user supplied the authenticated MONEYBALL scan report at 14:12 Brussels:
- 9 eligible European senior men's fixtures; all odds date pages completed (9/9).
- 36 API-Football date-odds events returned.
- 2 events matched the app fixtures by exact ID; 1 was already started/finished.
- The remaining matched bookmaker update was older than six hours.
- The response contained bookmaker groups and names (William Hill, Bet365, Marathonbet, BetVictor, Pinnacle, 1xBet), but no fresh mapped quotes were accepted.
- Result: checked_no_quotes, bookmakers_with_quotes=0, mapped_quotes=0.
- Account status in the screenshot: Pro active, 57/7500 requests, 7,443 daily requests remaining.
- The league catalogue marked eight competitions as having odds coverage. This metadata describes league-level availability; it does not prove that odds are returned for every fixture.
- The prior D1 overload did not recur; the scan completed successfully.

## Diagnosis

The remaining blocker was the event-level availability/freshness of bookmaker data, not the D1 write path. The six-hour freshness filter correctly rejected the stale quote and must not be relaxed. The all-date /odds?date=... request can omit a fixture that might still be retrievable through API-Football's documented fixture filter.

Official provider documentation supports GET /odds?fixture={fixtureId}, states that pre-match availability varies by league, season, fixture and bookmaker, and that odds are typically available 1–14 days before kickoff with updates about every three hours:
- https://www.api-football.com/documentation-v3
- https://www.api-football.com/news/post/how-to-get-started-with-api-football-the-complete-beginners-guide

## Change on this branch

Branch: feat/api-football-fixture-odds-fallback-20261221

- Keep the existing paginated all-bookmaker date scan as the primary source.
- Only after date pagination completes, identify future NS/TBD European fixtures whose league catalogue explicitly reports odds_available=true and that do not already have a confirmed bookmaker update within six hours.
- Probe missing/stale fixture IDs using the provider's documented /odds?fixture={id} filter.
- Limit targeted fallback to five requests per scan, preserve one request of per-minute headroom and five daily requests for other account operations, respect the actual remaining quota, and keep the existing 220 ms spacing.
- Persist a date+fixture probe timestamp in local browser storage and do not probe that same fixture again inside three hours.
- Do not run probes while date pagination is partial; reserve provider calls for completing the primary date-page cursor.
- Merge duplicate fixture responses and bookmaker groups, preferring newer provider update timestamps.
- Return diagnostics for candidates, attempts, matched fixture responses, bookmaker-bearing responses, empty results, rate-limit skips, cooldown skips, pagination deferrals and errors. Show these on the Matches scan report and retain a short summary in the D1 scan notes.
- Count every targeted odds request against the request budget used by the independent prediction shadow.
- A successful fixture lookup still must pass the existing six-hour freshness, market mapping, bookmaker identity, prematch and server-side quote validation. No stale odds are accepted.

## Preserved rules

- Any named bookmaker supplied by API-Football remains acceptable; exact provider name is recorded.
- Six-hour freshness limit is unchanged.
- MAIN minimum odds 1.40, normal EV +3%, calibrated probability threshold, MEGA rules and JACKPOT P>=75% per leg / EV +5% / 3–20 legs / AKO 2.80–3.00 are unchanged.
- No real-money bets are placed.
- No API key is moved out of the user's browser or sent to ChatGPT.
- OddsPapi remains an optional fallback only if a secret is configured; production health currently reports no OddsPapi key.
- This change cannot guarantee quotes: the provider may legitimately return no current odds for a particular fixture.

## Verification status

- Added unit coverage for successful fixture-specific retrieval, three-hour cooldown and daily/per-minute quota reservation.
- PR CI and production deployment are pending.
- Authenticated Android verification after this release remains required. A green build does not prove fixture-level provider responses contain fresh odds.