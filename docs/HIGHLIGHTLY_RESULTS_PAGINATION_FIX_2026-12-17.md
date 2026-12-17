# Highlightly result pagination repair — 2026-12-17

## Production defect

The production health snapshot after the 2026-12-17 deployment recorded the Highlightly run as `blocked` with:

- `due_matches=5`
- `provider_dates_requested=1`
- `verified_results_saved=0`
- `provider_errors=["HIGHLIGHTLY_DATE_EXCEEDS_FREE_PAGE_LIMIT:140"]`

The implementation requested only the first 100 matches and then rejected the entire date whenever `pagination.totalCount` was greater than 100. This treated a normal paginated response as a hard provider limit.

## Verified provider contract

The current Highlightly Football API documentation for `GET /matches` explicitly supports:

- `limit` from 0 through 100 (default 100)
- `offset` greater than or equal to zero
- a paginated envelope with `data` and `pagination.totalCount`, `pagination.offset`, and `pagination.limit`
- response headers `x-ratelimit-requests-limit` and `x-ratelimit-requests-remaining`

Official references:

- https://highlightly.net/football-api/documentation/ (Football.Matches, query parameters and response envelope)
- https://highlightly.net/football-api/documentation/getting-started/pagination/
- https://highlightly.net/football-api/ (Basic plan: 100 requests per day)

## Repair

- Read the first page with `limit=100&offset=0`.
- When the page metadata says more matches exist, read the next page using the provider-returned offset and limit.
- Cap one Worker scheduled run at two pages (maximum 200 records) because the Highlightly job is triggered twice per hour, i.e. 48 runs/day; the worst-case request budget is 96/day against the Basic plan's 100/day quota.
- Before a follow-up page, honour `x-ratelimit-requests-remaining`; do not issue another request when the provider reports zero remaining.
- Validate pagination offset, limit, stable total count and progress. Fail closed if metadata changes, no progress is made, the rate limit is exhausted, or more than two pages would be required.
- Do not use partial pages to settle results. All available pages for that selected date must be fetched before matching.
- Keep the existing independent FootyNomad + Highlightly agreement policy and exact fixture/score verification unchanged.
- Add page count and total matches available to the run summary for production diagnostics.

## Regression tests

The test suite covers:

1. A date with 140 results is fully collected in two pages (100 + 40), including when the optional rate-limit header is absent.
2. A zero remaining-quota header prevents the second request.
3. A date requiring more than two pages is blocked without silently processing a partial result set.
4. Changed totals and mismatched offsets are rejected.

## Acceptance gate

A successful CI run proves pagination behavior in tests. It does not by itself prove production provider coverage or settlement. After deployment, inspect the next `highlightly_results_sync` record. Require `provider_pages_fetched=2` and `provider_matches_available=140` for the previously blocked sample if the upstream date data is unchanged, then verify exact FootyNomad + Highlightly confirmations. Only a concrete match, prediction, coupon leg, coupon and idempotent bankroll entry can prove full settlement.
