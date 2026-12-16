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

## User scan diagnosis and dedicated-egress relay implementation — 2026-12-16

- User ran exactly one authenticated production scan at 19:24 Europe/Brussels. Screenshot shows: 2 fixtures, 6 predictions, 0 approved, 6 rejected, 0 fresh quotes; API diagnostic `RATE_LIMIT`; API-Football plan `Pro`, subscription active `true`, daily requests remaining `7497`.
- This confirms key recognition and active subscription; the provider's source-IP/network protection is the likely cause, not daily quota exhaustion. Do not trigger another scan from Cloudflare direct egress.
- API-Football's 2026-11-13 official guidance explicitly states shared serverless outbound IPs (including Cloudflare Workers) can trigger network protections even when the API key has remaining quota, and recommends dedicated static egress. Source: https://www.api-football.com/news/post/avoid-rate-limit-and-suspension-issues-with-shared-ips
- PR #104 merged to main: `5bfb34e985b9f62c480878b7fed4ba415ed1df3a`. CI and Cloudflare deploy workflow passed, including Wrangler dry-run and all-four-D1/seven-migration health verification.
- PR #104 adds a hardened, restricted Node relay at `services/api-football-egress`, Docker/Caddy HTTPS deployment, transport selector, fail-closed configuration, safe health reporting, and tests. The API-Football key remains on the relay in relay mode; Worker uses a separate bearer token. Only /status and validated /odds calls are permitted.
- Fresh production health after PR #104: `ok=true`, `api_football_key_configured=true`, `api_football_transport=direct`; four D1 databases ready, each 7/7 migrations. **Relay support is deployed but not activated.**
- No VPS was created and no paid resource was purchased. To activate the dedicated egress path, user must approve a small VPS monthly charge, create a VPS with its own dedicated public IPv4, point a DNS hostname at it, and set API_FOOTBALL_KEY + MONEYBALL_EGRESS_TOKEN on the VPS and API_FOOTBALL_EGRESS_URL + API_FOOTBALL_EGRESS_TOKEN in Cloudflare Worker production secrets. Deployment guide: `services/api-football-egress/README.md`. Android/Termux SSH steps are included.
- Hetzner official docs list Cloud Primary IPv4 at €0.50/month excluding VAT; VPS instance cost is additional and varies by plan. Do not provision until user explicitly approves the recurring cost.
- After configuration, verify health shows `api_football_transport=dedicated_egress`, then run exactly one authenticated scan and confirm API status plus imported fresh Belgian quotes. Do not rerun repeatedly.

## Authenticated production scan diagnosis and dedicated-egress relay — 2026-12-16 19:24 Europe/Brussels

- User ran exactly one authenticated production scan and shared the UI report.
- Result: 2 fixtures, 6 predictions, 0 approved, 6 rejected, 0 fresh odds; API-Football diagnostic `RATE_LIMIT`.
- API-Football account diagnostic from the same scan: plan `Pro`, subscription active `true`, daily requests remaining `7497`. This confirms the daily key quota was not exhausted; provider firewall/per-minute/shared-source-IP protection is the likely issue.
- API-SPORTS official guidance says network protection also considers the outbound IP and explicitly warns that shared serverless egress (including Cloudflare Workers) can trigger firewall/rate-limit responses despite remaining per-key daily quota. A dedicated static egress IP is the appropriate next path. Sources: https://www.api-football.com/news/post/how-ratelimit-works and https://www.api-football.com/news/post/avoid-rate-limit-and-suspension-issues-with-shared-ips
- PR #105 merged to main as `1e872eba23950e7cb5d5afedb93c856304ba81a7`. It adds optional Worker transport via `API_FOOTBALL_PROXY_URL` + `API_FOOTBALL_PROXY_TOKEN`, a restricted Node relay at `services/api-football-egress`, tests, Dockerfile and Cloud Run/VPC/Cloud NAT deployment guide. In proxy mode the API key is stored on the relay as Secret Manager secret `API_FOOTBALL_KEY`; relay bearer secret is `MONEYBALL_EGRESS_TOKEN`. The Worker key remains in place for direct-mode rollback.
- Relay endpoints are only GET `/v1/status` and GET `/v1/odds`, strict query allowlist, bearer auth, constant-time comparison, bounded request rate, no credential/header/query logging, and only documented quota headers forwarded.
- PR CI run `49873737778`: SUCCESS; 168 tests passed, relay Node syntax check, TypeScript, build and Wrangler dry-run all passed.
- Main CI run `49873981004`: SUCCESS. Production deploy run `49873981148`: SUCCESS, including verification of all four D1 databases and seven migrations.
- Live production health after deploy: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, `api_football_transport=direct`, all four D1 DBs ready 7/7 migrations, no missing tables. The relay is intentionally **not activated** until a static-egress host is provisioned and the user accepts its ongoing cost.
- Do not trigger another odds scan in direct mode; it is expected to encounter the same RATE_LIMIT diagnosis. Next step is to provision the relay on a dedicated static egress IP. Google Cloud Run with Direct VPC egress + Cloud NAT is documented. Public NAT + one in-use external IPv4 has a published baseline of `$0.0014/hour per assigned instance + $0.005/hour per external IP + $0.045/GiB processed`, before Cloud Run compute and internet egress; actual bill depends on instances and traffic. Source: https://cloud.google.com/nat/pricing. Obtain explicit budget approval before creating billable resources.
- Once provisioned, set Worker production secrets `API_FOOTBALL_PROXY_URL` (HTTPS Cloud Run origin) and `API_FOOTBALL_PROXY_TOKEN` (same value as relay `MONEYBALL_EGRESS_TOKEN`). Then run one authenticated scan and confirm API response and fresh Belgian quote counts.

## Zero-cost browser-direct API-Football transport — 2026-12-16

- User requires an easy/free solution: no Termux, no CLI commands, no extra paid hosting, no new app/tunnel/VM.
- Root diagnosis remains: 16 Dec scan on Cloudflare Worker saw `RATE_LIMIT` with API-Football Pro active and 7,497 daily requests remaining. API-SPORTS says shared serverless egress IPs (explicitly including Cloudflare Workers, Render, Railway, Vercel, etc.) can trigger network/firewall protection independently of the per-key daily quota. Official guidance: https://www.api-football.com/news/post/avoid-rate-limit-and-suspension-issues-with-shared-ips and https://www.api-football.com/news/post/how-ratelimit-works
- Simpler zero-infrastructure approach implemented in PR #107: make the API-Football `/odds` request directly from the signed-in user's browser (Android Chrome) using the user's own home/mobile ISP connection; then POST only the returned odds data to the existing authenticated D1 scan endpoint. API-Football has been tested by cors.dev in Oct 2026 with browser CORS enabled for requests carrying `x-apisports-key`: https://cors.dev/guides/free-football-api
- The API key is stored in this browser's origin-scoped localStorage under `moneyball.apiFootball.browserKey.v1`; it is never included in the POST body to Moneyball, is never stored in D1, and is never logged. The UI provides a password input and save/remove buttons. User needs to paste their existing Pro key once into this field on their own phone; do not ask them to share the key in chat. Warn users not to save on a shared/public device because localStorage is accessible to scripts running on the same origin.
- Browser scan performs one `GET /odds?date=...&timezone=Europe/Brussels&page=1` and follows provider pagination up to 10 pages, with only `x-apisports-key` header, CORS mode, no cookies. It sends filtered API response fixture data to D1; the secret itself is not sent to Moneyball. No `/status` request is made during scan to minimize provider calls; status is inferred by success of the odds endpoint.
- The existing backend continues to enforce fixture name/kickoff matching, six-hour freshness, Belgian bookmakers (Bwin/Unibet/Ladbrokes/Circus/betFIRST), supported markets, model coverage, probability threshold, EV +3%, and €5 stake. No D1 migrations or production secret changes.
- PR #107 merged; production commit `58a8a2075dc5c2b32f61e34eee97cc1b05de799c`. CI run `49879754851`: SUCCESS; 175 tests passed, TypeScript, build, Wrangler dry-run all passed. Cloudflare deploy job in same run succeeded and verified four D1 databases, each 7/7 migrations, no missing tables. The separate Cloudflare Workers Builds check may still independently report pending/failure; Wrangler production deploy succeeded.
- Live production health after deploy: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, schema ready, all four D1 DBs 7/7 migrations, no missing tables. The backend still reports Worker fallback transport `direct`; scan result now reports `api_football_transport=browser` when using the new default.
- **Not yet proven end-to-end:** user has not yet saved the API key in the new browser-local field and run one scan after deployment. The next user action is open `/mecze`, paste the existing API-Football Pro key into the local key field, save it, and run exactly one scan. Do not retry repeatedly. If provider responds with RATE_LIMIT from the user's ISP/mobile IP too, inspect the diagnostic; only then consider Oracle Always Free relay as fallback. No Termux/commands are required for the browser-direct path.

## Provider fixture matching repair — 2026-12-16 20:xx Europe/Brussels

### User evidence
- User shared the scan report: API-Football browser request succeeded and returned 100 odds fixture records, but 0 matched FootyNomad's 3 matches. Fresh odds remained 0, 9 predictions were rejected. Example FootyNomad fixture shown: `Loznica — Metalac GM` (already finished at 17:00).
- This confirmed the browser-direct transport itself was working; remaining issue was fixture crosswalk and the scan including started/finished matches.

### Repair deployed
- PR #108 merged; production commit `61f9df2d2841843a543a3498df24c8c8050ef137`.
- Added `server/utils/api-football-team-matching.ts` with conservative cross-provider team matching:
  - normalize accents/diacritics;
  - strip club prefixes FK/OFK/NK/FC/CF/SC/AC/AFC/Club;
  - transliterate Serbian Cyrillic to Latin;
  - handle initials such as `Metalac GM` ↔ `Metalac Gornji Milanovac`;
  - avoid generic-only false matches such as Manchester City vs Leicester City and United vs Manchester United;
  - require ordered home+away pair, within the existing 4-hour kickoff tolerance; choose nearest kickoff.
- Odds matching now counts teams independently of kickoff and separates team-name matches from kickoff-time mismatches. If still unmatched, report lists up to five sample provider team pairs. Scan diagnostics include team-name count, time mismatch count, started/finished fixture count, provider count, matched count, bookmaker count and mapped quote count.
- FootyNomad scan now creates new predictions only for future fixtures whose status is `scheduled`; live, finished, postponed and cancelled matches are not given new pre-match predictions. Existing rows/history are not deleted.
- CI Deno check reliability repaired: because the repo uses Bun's frozen lockfile, CI now uses Deno `--node-modules-dir=manual` and installs pinned `openai@4.52.5` with `bun add --no-save` to satisfy Supabase Edge Runtime type declarations without modifying package.json or bun.lock.
- Fixed a pre-existing TS error in `wyniki.tsx` by passing an empty variables object to the zero-input `useAction` mutation.

### Verification
- PR #108: merged.
- Validate CI run `49884578156`: SUCCESS; 182/182 Vitest tests passed, Supabase Edge function Deno type-check passed, TypeScript passed, build passed, Wrangler dry-run passed.
- Cloudflare deploy run `49884968752`: SUCCESS, including deploy and all four production D1 database checks (7/7 migrations each, no missing tables).
- Fresh live `/api/d1/health`: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, schema ready, all four D1 databases ready with 7/7 migrations. No migration or existing data change was involved in this repair.

### Still pending — real provider scan
- Browser API success is already evidenced by user's 100 returned positions. However a post-fix scan has **not** yet been run; do not claim new quotes imported.
- User should not scan again if no upcoming games remain today. At next available day with future European fixtures, use the saved device-local key and run exactly one scan. Do not repeatedly consume the paid API quota.
- Success criteria: `matched_fixtures > 0`, `fresh_belgian_quotes > 0`, and inspect bookmaker + market coverage. If no fixture match remains, the report now exposes sample API team pairs and distinguishes team-name vs kickoff mismatch.
- Existing approval gates remain untouched: fresh confirmed Belgian quotes, Poisson coverage/probability, +3% EV, and fixed €5 coupon stake. No odds are fabricated and no gates are bypassed.
