# MONEYBALL API-Football fixed-egress relay

This small Cloud Run service forwards only the two API-Football GET endpoints Moneyball needs (the CI pipeline also validates the relay's Node.js syntax): `/v1/status` and `/v1/odds`. It keeps the paid API key on the relay, authenticates the Worker with a separate random bearer token, rejects every other path/method/query, and forwards only documented rate-limit response headers. It never logs request headers, tokens, API keys, or query strings.

## Why this exists

The 2026-12-16 production scan showed an active Pro subscription and 7,497 daily requests remaining, but API-Football classified the odds request as `RATE_LIMIT`. API-SPORTS documents that shared serverless outbound IPs can trigger firewall/rate-limit protection independently of the per-key daily quota. A dedicated static egress IP is the appropriate next test.

## Deployment prerequisites

- A Google Cloud project with billing enabled.
- Cloud Run, Compute Engine and Cloud Build APIs enabled.
- A dedicated static external IPv4 routed through Cloud NAT.
- The API-Football key and a separate random proxy token stored as Secret Manager secrets.
- The Cloud Run service must route **all** outbound traffic through the VPC/Cloud NAT. Merely deploying to Cloud Run without the VPC/NAT route does not solve shared egress.

## Suggested Cloud Run architecture

`Moneyball Worker → HTTPS Cloud Run URL → Cloud Run → VPC → Cloud NAT → dedicated static IPv4 → API-Football`

Keep the Worker and D1 databases on Cloudflare. Only API-Football traffic goes through this relay.

## Create the service from Google Cloud Shell

Choose one region and use it consistently. Example: `europe-west1`.

1. Create a custom VPC and subnet.
2. Reserve one regional external IPv4 address.
3. Create a Cloud Router and Cloud NAT using that reserved address.
4. Create Secret Manager secrets named `API_FOOTBALL_KEY` and `MONEYBALL_EGRESS_TOKEN`.
5. Grant the Cloud Run runtime service account access to those two secrets.
6. Deploy this directory to Cloud Run with Direct VPC egress enabled, the chosen VPC/subnet, and egress set to `all`.
7. Set Cloud Run maximum instances to 1 initially; this keeps relay traffic predictable. The relay health handler supports both `/health` and `/healthz`.
8. Verify `https://<cloud-run-service-url>/healthz` returns `{"ok":true,...}`.

Example deploy command after VPC, NAT, secrets and IAM are ready:

```bash
gcloud run deploy moneyball-api-football-egress \
  --source services/api-football-egress \
  --region europe-west1 \
  --allow-unauthenticated \
  --network api-football-vpc \
  --subnet api-football-subnet \
  --vpc-egress all-traffic \
  --max 1 \
  --min 0 \
  --set-secrets API_FOOTBALL_KEY=API_FOOTBALL_KEY:latest,MONEYBALL_EGRESS_TOKEN=MONEYBALL_EGRESS_TOKEN:latest
```

The service is internet-reachable because the Cloudflare Worker must call it, but `/v1/status` and `/v1/odds` require the 32+ character bearer token. The health endpoint exposes readiness only. The relay itself stores the API key. The Cloud Run secret is named `MONEYBALL_EGRESS_TOKEN`; configure the same value in the Worker secret `API_FOOTBALL_PROXY_TOKEN`. Do not put either secret in source control or expose the bearer token in the browser.

## Configure the Cloudflare Worker after the relay is deployed

Add these **Production secrets** to the `moneyball-global` Worker:

- `API_FOOTBALL_PROXY_URL`: the HTTPS Cloud Run service origin, with no path/query.
- `API_FOOTBALL_PROXY_TOKEN`: the same random token stored in Secret Manager.

The existing `API_FOOTBALL_KEY` remains in Worker for rollback/direct mode, but when `API_FOOTBALL_PROXY_URL` is configured, the relay's API key is used for upstream requests.

Then run exactly one authenticated scan in `/mecze`. Confirm the plan is Pro, the API responds without `RATE_LIMIT`, and the imported/fresh Belgian quote counts are inspected. Do not repeat paid scans if the relay still reports a rate-limit/firewall response.

## Cost and safety

Cloud Run request compute may be low for this small relay, but a VPC, Cloud NAT and reserved IPv4 have ongoing charges. Check the current Google Cloud pricing calculator before enabling NAT. Do not create the resources until the monthly budget is accepted. If cost is too high, a small VPS with a dedicated public IPv4 can provide the same egress architecture, but it needs a stable HTTPS ingress URL and equivalent secret/access controls.
