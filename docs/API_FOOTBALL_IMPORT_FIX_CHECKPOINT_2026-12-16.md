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

## Final deployment verification — 2026-12-16 18:12 Europe/Brussels

- PR #101 was merged into `main` using squash merge.
- Final production commit: `2c8c166575248c4b91583e187cecdf522610d261`.
- Moneyball CI push run `49868269920`: SUCCESS (tests, TypeScript, build and Wrangler dry-run).
- Cloudflare deploy run `49868269789`: SUCCESS. The Cloudflare deploy job completed both `Deploy to Cloudflare Workers` and `Verify all four production D1 databases and seven migrations` successfully.
- Live production health endpoint rechecked after deployment: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds databases all ready, each 7/7 migrations, no missing tables.
- No D1 migrations or user-data changes were part of this fix.
- The new API-Football diagnostics are deployed. **Authenticated end-to-end odds import is still not verified** because the scan endpoint requires the user's existing signed-in session and cannot be safely called anonymously. Do not ask for password or API key. The next step is exactly one user-initiated scan from the authenticated `/mecze` screen; the new report will show API status, plan, subscription and quota fields, provider fixture counts, matched fixtures, bookmaker counts, imported mapped quotes and a safe diagnostic code.
- Do not claim that the original `provider_error` is resolved at provider runtime until this authenticated scan returns `checked`/a diagnostic and fresh Belgian quote count is inspected. If the code is `RATE_LIMIT` and mentions firewall/shared IP, investigate fixed egress/provider relay; do not loop paid scans.

## Follow-up quota-header correction — 2026-12-16

- PR #102 merged to `main`; commit: `6915714e287bb4c8e8f1fd9e00511c9fafe0d3a2`.
- Corrected the per-minute remaining quota header reader to use API-FOOTBALL's documented `X-RateLimit-Remaining` response header; added unit coverage for numeric, zero, absent and invalid values.
- Moneyball CI run `49870324221`: SUCCESS. Tests, TypeScript, build and Wrangler dry-run all passed.
- Cloudflare deploy workflow run `49870324259`: SUCCESS, including deploy and all-four-D1/seven-migration health verification.
- Fresh live health after this deployment: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds all ready, 7/7 migrations, zero missing tables.
- GitHub also received a separate failed `Workers Builds: moneyball-global` check (Cloudflare build ID `898fc6c0-5390-412a-8643-a7ec70b222b9`). Its GitHub summary contains only the dashboard link, no reason or annotations. This is distinct from the successful Nitro/Wrangler deploy workflow and the live health endpoint, both of which succeeded. Investigate the Cloudflare dashboard build separately when authenticated access is available; do not describe the live Worker as unavailable.
- Still pending: one authenticated user-initiated scan from `/mecze` to validate API-Football at runtime. Inspect its new diagnostic code, account/plan and quota, provider fixture counts, matched fixtures, bookmakers and mapped quotes. Never request the API key or password in chat. Do not retry repeatedly.
- Provider documentation warns that shared serverless outbound IPs, including Cloudflare Workers, can trigger IP/firewall throttling even when the API key still has quota. If the scan diagnoses `RATE_LIMIT`/firewall, assess a fixed-egress relay rather than repeatedly retrying from Workers.
