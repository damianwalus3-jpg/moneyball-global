# CP-GLOBAL-API-FOOTBALL-HISTORY-BATCH-2026-12-23

## Release state

- Project: MONEYBALL GLOBAL
- Repository: `damianwalus3-jpg/moneyball-global`
- Branch: `main`
- Merge commit: `5b226a25d196bd889237601dfdd16fa464d6e67c`
- PR: [#509 — Fix Global history batch limits and pre-match targeting](https://github.com/damianwalus3-jpg/moneyball-global/pull/509)
- PR-head CI: [51340930340](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51340930340) — SUCCESS, 96/96 test files and 1157/1157 tests.
- Post-merge main CI: [51342476905](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51342476905) — SUCCESS.
- Latest production deploy: [51342476910](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51342476910) — SUCCESS.
- Deployed main commit: `38a11d48ada71cbd4e59d2bffce00b674dfa4d9d`.
- Latest Cloudflare Worker version: `82c27914-d9f5-4f2f-98e2-46a25934cd97`.
- Production URL: `https://moneyball-global.damianwalus3.workers.dev`.
- Live `/api/d1/health`: `ok=true`, `schema_ready=true`; all four D1 databases (main, predictions_a, predictions_b, odds) ready at 17/17 migrations with zero missing tables.
- No D1 schema migration was needed for this change.

## User-provided production scan that triggered this repair

Screenshot from 2026-12-23 13:57:
- World fixtures: 59
- Pre-match fixtures: 31
- Started/finished/not pre-match: 28
- Model markets calculated: 56
- Model predictions: 14 created / 42 updated
- Matches with sufficient history: 4 / 31
- Matches without sufficient history: 27 / 31
- API-Football history requests: 10 / 110
- History results received/saved: 85
- Cache hits: 0
- Pending teams: 100
- History complete: false
- Shared GLOBAL archive: 17 countries, 520 search-token entries, 325 D1 rows fetched/added, 140 history rows used.

The API-Football plan snapshot showed Pro / active and 74,510 daily requests remaining. A provider minute-remaining header and account daily limit must be checked independently on every run; do not infer quota from the plan label or daily remaining value alone.

## Confirmed code-level causes

1. The browser history collector assembled team lookups from all 59 provider fixtures, including already started/finished matches, even though the GLOBAL server model only analyzes future pre-match fixtures.
2. `MAX_GLOBAL_TEAM_HISTORY_REQUESTS_PER_SCAN` was an arbitrary hard-coded cap of 10 requests. This was an application safety limit, not the API-Football Pro minute quota.
3. The scanner already reads the API-Football daily quota and the `X-RateLimit-Remaining` response header, so the fixed ten-call ceiling prevented the paid quota from being used effectively.

## Delivered in PR #509

### 1. Only request history for fixtures that can enter the pre-match model

- New helper `isGlobalHistoryTargetFixture` accepts API-Football `NS` only when kickoff is future-dated.
- It accepts `TBD` only while the fixture's date is today in `Europe/Brussels`.
- Live, finished, postponed/cancelled, old TBD and malformed fixtures are excluded before building the team-history request list.
- This prevents calls being spent on fixtures the server will later count as started/finished/not pre-match.

### 2. Quota-aware history batching

- Paid-plan request batch ceiling raised from 10 to 100 per manually triggered scan.
- Actual budget is always the minimum of:
  - confirmed API-Football daily requests remaining,
  - actual `X-RateLimit-Remaining` minute header where present,
  - remaining unique uncached team/league/season lookups,
  - hard ceiling of 100.
- If the minute header is unavailable, documented paid plans use a bounded fallback of at most 100; Free/unknown plans remain at 8.
- Pro/Ultra/Mega are paced at 500 ms between calls (maximum 2 requests/second, 120/minute), below the official Pro limit of 300 requests/minute / 5 requests/second.
- Free/unknown plans retain 7.5-second pacing.
- The 12-hour cache remains keyed by team + league + season. Repeated runs therefore resume through cached teams rather than repeat requests.
- Provider 429/cooldown is not bypassed; no key rotation, proxy evasion or forced calls.

### 3. More useful scan diagnostics

History diagnostics now include:
- request budget for the current scan,
- API plan,
- daily quota remaining and daily quota limit,
- minute quota remaining from response headers,
- inter-request pacing interval,
- requested/cached/pending teams, result count and completion state.

This distinguishes an application cap, actual minute limit, daily limit and incomplete provider response.

### 4. UI guidance

The GLOBAL history checkbox explains that history supplementation:
- only applies to upcoming pre-match fixtures,
- can request up to 100 unique team histories in one scan, subject to live quotas,
- uses 500 ms pacing for paid plans,
- continues to store cache for 12 hours,
- never fetches odds or creates coupons.

## Validation

- PR CI: 96/96 test files, 1157/1157 tests.
- TypeScript: PASS.
- Cloudflare Worker build: PASS.
- Generated Cron Trigger and scheduled handler validation: PASS.
- Wrangler bindings dry-run: PASS.
- Post-merge main CI: SUCCESS.
- Cloudflare production deploy: SUCCESS.
- Read-only production SQL smoke tests: PASS.
- All four D1 production databases: 17/17 migrations each, no missing tables.

### Regression tests added

- NS future fixture is a valid history target.
- NS past, live 1H, finished FT, yesterday TBD and malformed fixture are excluded.
- Same-day TBD in Brussels is a valid history target.
- Quota helper caps paid-plan batch to 100, but respects lower minute quota, daily quota and missing-team count.
- Integration test includes future NS + started/finished fixtures and confirms only upcoming pre-match team histories are requested.
- Unknown quota and inactive subscription still fail closed.

## Official API-Football rate-limit reference

`https://www.api-football.com/news/post/how-ratelimit-works` (published 2026-06-12) states Pro: 300 requests/minute / 5 requests per second, Ultra: 450/minute / 7.5 per second, Mega: 900/minute / 15 per second; Free: 10/minute. The application deliberately uses lower rates than the provider ceilings.

## Remaining verification

- The fix is deployed; live health confirms the Worker and all D1 databases are ready.
- Live `/api/d1/health` after the latest deploy confirms OpenFootball v4 active, 83 completed archive league seasons, 0 running, 0 failed, 18,283 imported fixtures and 18,283 completed results. The source queue expects 140 files; last processed path is `faroe-islands/2025_fo1.txt`, so the worldwide queue is not complete.
- A fresh authenticated GLOBAL scan after PR #509 is still needed to verify the real user-account outcome: history request budget, actual minute/daily counters, cache hits, pending teams and matches with sufficient history.
- Do not claim a higher history-coverage count until that post-release scan reports it.
- Do not enable GLOBAL odds, EV, coupon generation, bankroll or settlement from this change. GLOBAL remains analysis-only.

## Safety invariants

- API key remains local in the user's browser; never send it to Worker, D1, GitHub, logs or chat.
- Never evade provider 429/cooldown or rotate keys to bypass limits.
- Do not invent missing historical results, xG, odds, forecasts or probability estimates.
- Do not borrow domestic team history across countries. Preserve same-country and approved tournament scope.
- Do not claim improved prediction accuracy or profitability from request/coverage counts alone.
