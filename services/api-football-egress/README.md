# Dedicated API-Football egress relay

This small service gives Moneyball a stable, dedicated outbound IPv4 address for API-FOOTBALL requests. The rest of Moneyball remains on Cloudflare Workers and D1.

API-FOOTBALL documents that shared serverless egress IPs can trigger network-level rate limiting even when an account still has daily quota. A small VPS is the supported low-complexity remedy. This relay is intentionally restricted: it is **not** a general-purpose proxy.

## Architecture

`Moneyball Cloudflare Worker → HTTPS + bearer token → this relay on a dedicated VPS IPv4 → API-FOOTBALL`

- The API-Football key is stored only as a VPS environment secret when relay mode is enabled.
- The Worker sends a separate long random relay token, never the API key.
- Only `GET /v1/status` and validated `GET /v1/odds` are accepted.
- The relay forwards only API-Football quota headers.
- It does not log request headers, tokens, API keys, or response bodies.
- Caddy provides HTTPS and automatically renews the public certificate.
- The health endpoint exposes readiness booleans only.

## VPS requirements

A small Ubuntu 24.04 VPS with its own dedicated public IPv4 is sufficient. The VPS must not be a shared serverless/PaaS egress service. Hetzner Cloud documents its Primary IPv4 as a separate €0.50/month item (excluding VAT); the server itself is billed separately. Choose a low-cost EU location.

You need a DNS hostname pointing to the VPS IPv4 so Caddy can issue a trusted HTTPS certificate. A free DuckDNS hostname is sufficient; alternatively use a domain you already own.

Firewall:
- Allow inbound TCP 22 only from your own IP if practical.
- Allow inbound TCP 80 and 443 from the internet for certificate issuance and HTTPS.
- Do not expose port 8080. Docker only exposes it internally.
- Use SSH keys; disable password SSH after confirming key access.

## Deploy on Ubuntu (Android/Termux is sufficient)

1. Create the VPS with Ubuntu 24.04 and a dedicated public IPv4.
2. Create a DNS A record (or DuckDNS hostname) pointing to that IPv4.
3. Connect from Termux: `ssh root@YOUR_VPS_IPV4`.
4. Install Docker Engine and the Docker Compose plugin using Docker's official Ubuntu instructions.
5. Copy this `services/api-football-egress` directory to the VPS. For example, from a local clone: `scp -r services/api-football-egress root@YOUR_VPS_IPV4:/opt/moneyball-api-egress`.
6. On the VPS run:
   ```sh
   cd /opt/moneyball-api-egress
   cp .env.example .env
   openssl rand -hex 32
   nano .env
   ```
7. Set `EGRESS_HOST` to the DNS hostname, `API_FOOTBALL_KEY` to the paid API-Football key, and `MONEYBALL_EGRESS_TOKEN` to the generated random value. Keep `.env` private; never commit or send it in chat.
8. Start the service: `docker compose up -d --build`.
9. Verify: `curl https://YOUR_EGRESS_HOST/health`. It must return `ok: true`, `api_key_configured: true`, and `auth_configured: true`. This health response does not test the provider key.

## Connect Moneyball Worker

In Cloudflare Dashboard → Workers & Pages → `moneyball-global` → Settings → Variables and Secrets → Production, add:

- `API_FOOTBALL_EGRESS_URL` = `https://YOUR_EGRESS_HOST`
- `API_FOOTBALL_EGRESS_TOKEN` = the same random token as `MONEYBALL_EGRESS_TOKEN` on the VPS

The Worker prioritizes dedicated egress whenever both values are present. It will **not** silently fall back to Cloudflare's shared egress if relay configuration is partial or invalid. Existing `API_FOOTBALL_KEY` can remain configured during migration; in relay mode it is not sent to API-Football. Once the relay is verified, the duplicate Worker secret may be removed manually if desired.

After the Worker deployment, `/api/d1/health` should report `api_football_transport: "dedicated_egress"`. Then run exactly one authenticated scan from `/mecze` and inspect the API status, minute quota, and imported Belgian quote count.

## Operations

- Check relay health: `curl https://YOUR_EGRESS_HOST/health`.
- Logs: `docker compose logs --tail=100 relay caddy`. The app intentionally logs only startup; never add secrets or provider payloads to logs.
- Update: copy the new service files and run `docker compose up -d --build`.
- Do not expose the relay token in URLs, screenshots, issue reports, or chat.
- If the provider still returns RATE_LIMIT from the dedicated IPv4, contact API-FOOTBALL support with timestamp, HTTP status, plan, remaining daily quota, and the dedicated source IP. Do not retry repeatedly.

## Local tests

From the repository root:

```sh
bun run test -- services/api-football-egress/server.test.mjs
```
