# MONEYBALL API-Football relay — zero-monthly-cost deployment

The relay is deliberately separated from the main Moneyball application. The recommended zero-monthly-infrastructure-cost option is an Oracle Cloud Infrastructure (OCI) **Always Free** VM with its own public IPv4 address. Do not create Google Cloud NAT, Cloud Run, a paid VPS, or any other billable resources for this setup.

## Why a separate egress host is needed

The production scan on 2026-12-16 showed API-Football Pro active and 7,497 daily requests remaining, but the provider returned `RATE_LIMIT`. API-SPORTS explains that shared serverless egress IPs can trigger network-level protection independently of an API key's daily quota. It specifically lists Cloudflare Workers among platforms whose outbound IPs may be shared. See the official article: https://www.api-football.com/news/post/avoid-rate-limit-and-suspension-issues-with-shared-ips

The relay keeps the rest of Moneyball on Cloudflare. Existing API-Football application tasks continue to use `/status`, date-scoped `/fixtures`, and `/odds` through this relay when configured. The European season archive also uses the tightly scoped `/leagues?season=...` (the complete season catalogue is returned in one response; `/leagues` does not accept `page`), `/fixtures?league=...&season=...&page=...&timezone=Europe/Brussels`, and `/standings?league=...&season=...` endpoints. The dedicated D1 result-settlement task is separate: it uses FootyNomad and ESPN for final-result confirmation and does not call API-Football. This does not disable or retire the API-Football relay or any other API-Football workflow.

## Free architecture

`Moneyball Worker → HTTPS → OCI Always Free VM (reserved public IPv4) → API-Football Pro`

OCI documents Always Free compute for the life of the account, including up to two AMD E2.1.Micro VMs or Ampere A1 resources (within stated CPU/RAM limits). The E2.1.Micro shape includes one public IP and internet connectivity. Reserved public IPs are persistent and Oracle states that using the reserved-IP feature is free. Official references:

- Always Free compute and networking: https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
- Public IP types and management: https://docs.oracle.com/en-us/iaas/Content/Network/Tasks/managingpublicIPs.htm
- Reserved public IP feature: https://www.oracle.com/cloud/networking/virtual-cloud-network/faq/

**Important limitation:** Oracle may reclaim Always Free compute instances it classifies as idle over a seven-day period. This is not a guaranteed production SLA. Always Free capacity may also be temporarily unavailable in the selected home region. Do not upgrade to Pay As You Go or create resources outside the Always Free allowance for this project.


## Supported Node.js runtime

The installer explicitly adds the signed NodeSource **26.x** APT repository using NodeSource's documented `nodistro` suite, pins the NodeSource `nodejs` package at priority 600, and verifies that the installed major version is at least 26. Do not rely on Ubuntu 24.04's default `nodejs` package: its package catalogue lists Node.js 18.19.1, and Node 18 is end-of-life. Node.js 26 is the Active LTS release line, with scheduled end-of-life on 2029-04-30. The installer supports OCI's common `amd64` and `arm64` compute architectures and fails closed on other architectures.

## 1. Create only an Always Free VM

1. Open https://cloud.oracle.com/ and create/sign in to an OCI Free Tier account.
2. Select your home region. Always Free compute must be created in that home region.
3. Open Compute → Instances → Create instance.
4. Name it `moneyball-api-egress`.
5. Select Ubuntu 24.04 (or another currently marked Always Free eligible Ubuntu image).
6. Select `VM.Standard.E2.1.Micro` and verify the console explicitly shows **Always Free** before creating it. If this shape is unavailable, you may use `VM.Standard.A1.Flex` only within the Always Free allowance (up to 1 OCPU and 6 GB RAM for this small relay).
7. Use a public subnet, assign a public IPv4 address, and add your SSH public key. Do not create a NAT Gateway or Load Balancer.
8. Create the instance only if the final cost summary shows zero monthly cost / Always Free eligible resources.

## 2. Keep the public IP stable

In the instance details, open the primary VNIC and its primary private IP. Create a **Reserved Public IP** in the same region and assign it to that private IP. Oracle documents reserved public IPs as persistent across instance replacement; the reserved-IP feature itself has no charge. Record the address. Do not delete the reserved IP when rebuilding the VM.

If the console does not offer a free/eligible reserved public IP in your tenancy, stop rather than selecting any paid networking service. An ephemeral IP is not an acceptable production substitute because it can change when the instance is terminated.

## 3. Allow only the required inbound ports

In the VM's Network Security Group or subnet Security List, add ingress rules:

- TCP 22 from your own current IP only (SSH administration).
- TCP 80 from `0.0.0.0/0` (Let's Encrypt certificate validation and HTTP redirect).
- TCP 443 from `0.0.0.0/0` (HTTPS requests from Cloudflare Worker).

Do **not** open port 8080. The relay binds to localhost on the VM. Use SSH keys; do not enable password SSH login.

## 4. Set up a free HTTPS hostname

For a quick no-purchase hostname, use the public IP with nip.io, for example `203.0.113.10.nip.io` (replace the example address with the reserved IP shown in OCI). The nip.io hostname resolves to the embedded IPv4 address. The setup script requests a free Let's Encrypt certificate through Certbot.

If nip.io is unavailable in your network, use a domain you already own; do not buy a domain just for this project.

## 5. Install the relay from the VM

Connect to the Ubuntu VM over SSH from OCI Cloud Shell (available in the browser) or another SSH client. Then run:

```bash
curl -fsSL https://raw.githubusercontent.com/damianwalus3-jpg/moneyball-global/main/services/api-football-egress/setup-oci.sh -o setup-oci.sh
sudo bash setup-oci.sh
```

The installer asks for:
- HTTPS hostname (the IP-based `.nip.io` hostname or a domain you already own).
- Email for Let's Encrypt certificate expiry notices.
- API-Football Pro key (input is hidden).
- A separate bearer token of at least 40 random characters (input is hidden).

Generate a strong token in the VM shell with `openssl rand -hex 32`, then paste it at the prompt. The installer stores both secrets in `/etc/moneyball-egress.env` with root-only permissions, installs the Node relay as a systemd service, and configures Nginx + Let's Encrypt HTTPS. It does not print the secrets.

After installation, check:
```bash
curl -fsS https://YOUR-HOSTNAME/healthz
```
Expected response includes `"ok":true`. This checks relay readiness only; it does not yet prove API-Football accepts the egress IP.

## 6. Connect Cloudflare Worker

In Cloudflare Dashboard → Workers & Pages → `moneyball-global` → Settings → Variables and Secrets → **Production**, add:

- `API_FOOTBALL_PROXY_URL`: `https://YOUR-HOSTNAME` (origin only, no path).
- `API_FOOTBALL_PROXY_TOKEN`: exactly the bearer token entered into the installer (same value as relay `MONEYBALL_EGRESS_TOKEN`).

Keep the existing `API_FOOTBALL_KEY` secret in Cloudflare for direct-mode rollback. When the proxy URL is set, the relay is used for API-Football calls and the provider key remains on the VM.

## 7. One controlled verification scan

Only after HTTPS health is good and both Worker secrets are configured, run **one** authenticated scan from Moneyball `/mecze`. Confirm:
- API-Football status is `checked`, not `provider_error` or `RATE_LIMIT`.
- `api_football_odds_imported` is greater than zero.
- `fresh_belgian_quotes` is greater than zero.

If the provider still returns `RATE_LIMIT`, stop; do not retry repeatedly. We will inspect the response and provider support route first.

## Cost and reliability guardrails

- No Google Cloud NAT, Cloud Run, paid VPS, paid proxy, paid DNS, or other paid add-ons.
- Use only OCI resources explicitly labelled **Always Free** and the free reserved-public-IP feature.
- Oracle may reclaim Always Free VMs it deems idle during a seven-day period; this free option is best-effort, not a production uptime guarantee.
- OCI sign-up may request payment-card verification. Do not upgrade the account or select Pay As You Go resources for this relay.
- The API-Football Pro subscription is already your existing paid service; this guide adds no new paid service.
