# MONEYBALL GLOBAL — API-Football odds import fix
Date: 2026-12-16 (Europe/Brussels)

## User-visible production issue
The 16 Dec scan completed with 2 fixtures, 6 predictions, 0 approved, 6 rejected, 0 fresh Belgian quotes and `api_football_status=provider_error`. The user confirmed the Cloudflare Worker production secret `API_FOOTBALL_KEY` is configured with a paid API-Football key. Do not request or expose the key.

## Root cause found in integration code
The odds request explicitly sent both `x-apisports-key` and `Accept: application/json`. Current API-Football documentation says its API accepts only the `x-apisports-key` request header and warns that additional headers can cause request errors. The unsupported explicit `Accept` header has been removed from the odds request. The new status probe also sends only `x-apisports-key`.

This is a concrete integration defect. The original scan error did not preserve the provider response, so it is not possible to claim this was the only cause until a post-deploy provider call succeeds.

## Changes on this branch
Branch: `fix/api-football-header-and-diagnostics-20261216`

- Added `server/utils/api-football.ts` with safe error classification:
  - authentication / invalid key
  - rate limiting / firewall / shared-IP blocks
  - subscription or endpoint access
  - invalid request
  - provider unavailable
  - network failure / unknown provider failure
- Added unit tests in `server/utils/api-football.test.ts`, including a shared-IP firewall case.
- Scan now calls API-Football `/status` before importing odds. It extracts only plan name, active status, daily request usage/remaining count, and per-minute remaining count. Account name/email are never returned or persisted.
- The API-Football `/status` endpoint is documented as not counting against the daily quota.
- Removed the explicit `Accept` header from `/odds`; only `x-apisports-key` is explicitly sent.
- Provider errors are no longer swallowed into a generic status. Safe diagnostic code, Polish message and HTTP status are returned.
- Empty odds responses are split into no provider fixtures, no fixture match, no supported Belgian bookmaker, or no supported mapped market.
- The UI displays plan, subscription status, remaining quota, provider result counts and a safe explanation.
- Scan notes retain a compact diagnostic for later viewing.

## External API constraints to remember
API-Football documents pre-match odds as available typically 1–14 days before kickoff, with updates around every 3 hours; availability depends on league, season, fixture and bookmaker. A same-day fixture can legitimately have no odds even when the API call works.
API-Football also documents that shared serverless outbound IPs can contribute to firewall/rate-limit blocks. If diagnostics classify this, do not mislabel it as an invalid key; a dedicated static egress IP may be needed for stable provider access.

Official documentation:
- https://www.api-football.com/documentation-v3
- https://www.api-football.com/news/post/how-ratelimit-works

## Verification state
- Unit tests added; CI result pending.
- Type-check/build and Wrangler dry-run pending.
- PR and production deploy pending.
- Do not rerun paid odds scan until the fix is deployed.
- After deployment, user should run exactly one authenticated scan in /mecze and inspect the new API-Football diagnosis.
- Do not approve predictions unless fresh, confirmed Belgian bookmaker quotes and the existing model/EV gates pass.
- No D1 migrations or historical-data changes are included.

## Continuation steps
1. Verify CI, typecheck, build and Wrangler dry-run.
2. Merge only after successful gates.
3. Confirm Cloudflare production deployment and live health.
4. Ask user to trigger one scan while logged in; analyse `api_football_diagnostic`, account plan/limits and import counts.
5. If it reports a shared-IP block, assess a fixed-egress provider relay rather than repeatedly retrying from Cloudflare Workers.
