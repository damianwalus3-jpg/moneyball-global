# MONEYBALL — D1 match page failure diagnostics

Date: 2026-12-20 (Europe/Brussels)

## User-visible incident

- The Android screenshot at 11:47 shows the authenticated "Terminarz / Mecze" route rendering: "Nie udało się pobrać meczów z D1."
- This is a match-page read failure, not evidence that the football prediction model or coupon generator failed.
- The previous public D1 health check (`ok=true`, four databases ready, 16/16 migrations) is insufficient to prove that the authenticated `GET /api/d1/matches` route can read every required table and shard.

## Code findings

- Frontend source: `src/routes/_authenticated/mecze.tsx` uses `liveD1MatchPageQuery()`, which calls `GET /api/d1/matches`.
- Before this repair, the page displayed a fixed generic message and discarded `query.error.message`.
- Server source: `server/routes/api/d1/matches.get.ts` previously converted every exception in its read path to `MATCHES_QUERY_FAILED` without logging the exception or identifying the failing phase.
- The route performs several independent reads: session lookup, today's matches, predictions in main / predictions A / predictions B, API-Football forecast snapshots, and latest scan metadata.
- Therefore, the earlier health check did not validate the path that failed in the user's screenshot.

## Diagnostic improvement in this branch

- Add a safe stage marker for session lookup, match query, each predictions database, provider forecasts and latest scan.
- Log the underlying exception in Worker logs with the stage; do not return SQL text, user data or secrets to the browser.
- Return only a safe diagnostic stage and exception class to the authenticated client.
- Display the API's actual safe error message in the Mecze error panel instead of hiding it.
- Keep the Europe/Brussels date validation behavior unchanged.

## Safety and scope

- No changes to prediction probabilities, Poisson settings, eligibility thresholds, EV gates, bookmaker prices, coupon construction or fixed €5 virtual stake.
- No production records, coupons, settlements, bankroll transactions or D1 schemas are modified.
- This is a diagnostics/observability repair, not yet proof that the underlying production database error has been fixed.
- The underlying cause still requires a real authenticated request or the corresponding Cloudflare Worker log entry.

## Verification

- Branch: `fix/diagnose-d1-match-page-errors-20261220`.
- CI and deployment status: pending until PR verification and merge.
- Live Cloudflare log access was attempted, but the metered browser run did not start because its separate wallet balance was $0.00. No production settings were changed.


## Follow-up — scan duration on mobile (2026-12-20)

- User reports that the manual scan button remains at "Analizuję…" and does not complete.
- Code audit found that one browser scan could consume up to 100 paginated odds requests in a single mutation. Each provider request has a 25-second timeout and requests are paced sequentially. This could leave the Android UI pending for an excessively long time.
- Branch `fix/bound-browser-odds-scan-duration-20261220` caps odds pagination to 5 pages per scan. The existing local cursor preserves the next page, and the UI already exposes a continuation action when more pages remain.
- Daily and per-minute API quotas, freshness rules, fixture scope, model thresholds, and coupon logic are unchanged.
- This bounds one part of the scan. The full authenticated end-to-end scan still needs confirmation on the user's Android browser after deployment.


## Follow-up — API-Football archive catalogue parameter bug (2026-12-20)

- User screenshots show API-Football archive import failing for seasons 2025 with `page: The Page field do not exist`, and 2024/2026 with rate-limit errors. The archive dashboard reports 46 OpenFootball league-seasons / 11,259 matches, but zero API-Football league-seasons, zero standings rows, and zero xG rows.
- Official API-Football v3 documentation lists `season` as a supported `/leagues` query parameter and does not list `page`; this endpoint returns the filtered league catalogue in one response. Pagination is documented for endpoints such as `/players` and `/odds/mapping`, not `/leagues`. Source: https://www.api-football.com/documentation_v3
- Branch `fix/api-football-league-catalog-pagination-20261220` removes the unsupported `page` parameter from `/leagues?season=YYYY` and marks that filtered catalogue response complete in one request. A regression test asserts the exact supported path.
- This does not bypass API rate limits. Existing shared cooldown and request budget remain in force. Once the cooldown expires, the importer can retry the season catalogues correctly.
- This does not yet populate standings/fixtures/xG; those remain separate importer stages and must be verified from production archive counts.


## Follow-up — distinguish API minute throttles from exhausted daily quota

- The Android archive screenshot records API-Football's explicit message: `You have exceeded the limit of requests per minute of your subscription.`
- The archive importer previously mapped every `RATE_LIMIT` to a 12-hour retry delay. That was unnecessarily long for a minute-level throttle and left API-Football catalogue seasons queued for much of the day.
- Branch `fix/archive-rate-limit-retry-window-20261220` sets a 30-minute retry for explicit per-minute throttles, keeps 12 hours for other rate-limit errors (including daily allowance exhaustion), and 6 hours for ordinary provider failures.
- Existing shared circuit-breaker cooldowns, one API request per 15-minute importer run, 96/day maximum, and no-fabricated-data policy are unchanged.
- Regression tests cover minute throttles, daily quota exhaustion, and generic provider failure.


## Follow-up — explain incomplete browser odds pagination (2026-12-20)

- The browser retains its odds pagination cursor when not all provider pages are fetched. Before this follow-up, Matches still showed `Kontynuuj pobieranie kursów` even after the cached API-Football account status showed no daily requests or no per-minute requests remaining.
- This could lead to repeated clicks that cannot fetch another page. The cursor must remain saved so it can resume later without restarting at page one.
- Branch `fix/explain-odds-continuation-quota-state-20261220-r2` exposes the continuation page and detects cached daily/minute quota exhaustion. The action now shows page X/Y and a quota-specific label and is disabled while quota is blocked. A minute block becomes retryable after a safe 65-second interval; daily limit remains blocked until the next Brussels day.
- Regression tests cover saved cursor visibility, daily quota block, minute quota cooldown, and cooldown expiry.
- No odds, predictions, coupon legs, model probabilities or bookmaker snapshots are changed by this UI fix.


## Follow-up — remove unsupported page parameter from historical fixture import (2026-12-22)

- The Android screenshot at 08:40 shows the 2024 England / Premier League archive item failing with an API-Football HTTP 200 response containing the validation error `page: The Page field do not exist`.
- The earlier catalogue fix already calls `/leagues?season=YYYY` without `page`. Inspection found a second unsupported parameter in the fixture importer: `/fixtures?league=...&season=...&page=1&timezone=Europe/Brussels`.
- Current official API-Football v3 documentation lists `league`, `season`, and `timezone` for `/fixtures`, but does not document `page`; pagination is explicitly documented for other endpoints such as pre-match `/odds`. Source: https://www.api-football.com/documentation_v3
- The fix adds a validated fixture-path builder that omits `page` and treats the season-scoped fixture response as one complete result, then records the league-season as completed only after the response is accepted and saved.
- Regression tests require the exact path `/fixtures?league=39&season=2024&timezone=Europe%2FBrussels` and assert that it contains no `page=`.
- The importer still performs at most one API-Football request per 15-minute archive run (96/day). No quota bypass, retry storm, manual D1 write, fabricated result, xG or standings row is introduced.
- Existing error rows retain their stored retry/backoff timestamps. Do not claim the 2024 archive import is fixed at runtime until a subsequent scheduled retry succeeds and production counts show saved API-Football fixtures.
