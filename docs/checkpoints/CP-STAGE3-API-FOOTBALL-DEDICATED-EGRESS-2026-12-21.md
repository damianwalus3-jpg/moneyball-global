# Stage 3 — API-Football dedicated egress configuration and safety

Date: 2026-12-21 (Europe/Brussels)

## Confirmed transport configuration

- Moneyball's worker environment uses `API_FOOTBALL_PROXY_URL` and `API_FOOTBALL_PROXY_TOKEN`.
- `fetchD1ApiFootballResults` reads these values and passes them to the shared `fetchApiFootball` transport helper.
- The transport helper routes to `https://relay-origin/v1/fixtures?... ` with a Bearer token and does not send `x-apisports-key` from the Worker when proxy mode is active.
- The helper has a fail-closed partial configuration rule: if a proxy URL is present without a sufficiently long token, it throws and does not fall back to direct shared Cloudflare egress.
- The API-Football key remains on the relay as `API_FOOTBALL_KEY`; the separate relay token is `MONEYBALL_EGRESS_TOKEN`.
- Therefore the public OCI setup guide's `API_FOOTBALL_PROXY_URL/TOKEN` names are correct. The internal `api-football-transport.ts` module uses an `EGRESS_URL/TOKEN` model for health reporting and is deliberately adapted from Worker `PROXY_*` secrets by the route.

## Relay security review

- Only GET is permitted.
- Target is fixed to the API-Football v3 origin; users cannot supply arbitrary hosts.
- Endpoint allowlist: status, Brussels-date fixtures, limited odds, league-season archive, fixture-scoped statistics and standings.
- Query parameters are strict allowlists with range checks.
- Bearer authentication uses constant-time comparison.
- A per-process rate cap of 240 requests/minute returns HTTP 429 with Retry-After.
- Only documented quota headers are forwarded; arbitrary upstream headers and credentials are not exposed.
- Upstream fetch has a 25-second timeout.
- The process binds to localhost behind Nginx/Caddy in the installation path; provider API key and relay token are held in root-only environment storage.
- Security tests cover unauthenticated access, unsupported paths, invalid query params, provider key handling, quota headers and 429 responses.

## Additional regression tests prepared on a separate branch

Branch: `test/api-football-proxy-env-bridge-20261221`

1. Assert the real result-fetch path uses `API_FOOTBALL_PROXY_URL/TOKEN` and calls the relay URL with `Authorization: Bearer ...`.
2. Assert the provider key is not sent by the Worker when proxy mode is enabled, even if a direct fallback key is present.
3. Assert incomplete relay configuration does not silently fall back to shared Cloudflare egress and does not make an outbound request.

## Production limitation

- Current production health still reports `api_football_transport=direct`; no relay host is yet configured.
- The 22:00 UTC result-sync run received a real API-Football `RATE_LIMIT` response after one request, and skipped the remaining three date requests. The D1 cooldown query itself now reads successfully.
- OCI setup remains a manual account operation: create only a VM and Reserved Public IP explicitly marked Always Free, install the relay, validate its HTTPS health, and then set the two production Worker secrets. No VM, IP, paid resource or secret change was created by this code work.
- Do not run repeated API-Football scans in direct mode while provider rate limit is active.
- Once the relay is configured, verify health shows `api_football_transport=dedicated_egress` and perform exactly one controlled authenticated scan.

