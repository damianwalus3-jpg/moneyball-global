# Result synchronization completion status — 2026-12-22

## Latest verified code/deployment
- PR #483 merged: `1c7a5c1c97a4da1669ced02941fa1b3f5a6647c4`.
- CI run `51095880452`: SUCCESS.
- Cloudflare deploy run `51095880355`: SUCCESS.
- Later main commits were also deployed successfully (CI `51096786439`, deploy `51096636513`).
- PR #483 introduced transport-aware API-Football cooldown (6 hours for direct/shared Cloudflare egress; normal interval for dedicated egress) and durable exponential TheSportsDB cooldown (1h, 2h, 4h... max 24h). Existing independent sources and dual-source confirmation are unchanged.

## Production behavior observed after PR #483
Read-only production `/api/d1/health` returned:
- Latest main run: 2026-12-22 15:30:46Z; status `partial`.
- Due matches: 152.
- Verified results saved: 118.
- API-Football: transport `direct`, HTTP 429; one request, three skipped; cooldown until 21:30:46Z.
- TheSportsDB: HTTP 429; one query, 21 skipped; durable cooldown until 16:30:46Z, failure count 1.
- Other sources continued: ESPN returned 40 fixtures, OpenMatchday 5, FootyNomad 23 candidates.
- Unmapped competition: Malta / FA Trophy.
- Highlightly separate scheduled run was `success`, 2 fixtures matched and 1 independently confirmed result saved.
- The latest main run predates PR #483 deploy (run 15:30Z; deployment 15:31Z), so the new durable TheSportsDB cooldown behavior is not yet demonstrated by a post-deploy main run. Do not claim that production validation is complete until a later run is inspected.

## Why API-Football is not yet on dedicated egress
The repository already contains a complete, tested OCI Always Free relay service:
- `services/api-football-egress/server.mjs`
- `services/api-football-egress/setup-oci.sh`
- `services/api-football-egress/README.md`
- systemd + Nginx + Let's Encrypt, localhost-bound upstream, allowlisted API paths, bearer auth, root-only secrets.
- The application already supports `API_FOOTBALL_PROXY_URL` and `API_FOOTBALL_PROXY_TOKEN`; it retains `API_FOOTBALL_KEY` for direct-mode rollback.

However, no OCI tenancy, VM, reserved IP, hostname, relay bearer token, or Cloudflare production secret values were available to this engineering session. These are owner-controlled external resources and credentials. Do not fabricate them, create paid resources, or place secrets in GitHub. Therefore the relay has not been provisioned and production remains `direct`.

## Owner action required to finish dedicated egress
From an Android browser:
1. Sign in/create an OCI Free Tier account and select the account's home region.
2. Create only an explicitly Always Free eligible Ubuntu VM (E2.1.Micro or permitted A1 capacity) with a stable reserved public IPv4. Do not upgrade or select paid resources.
3. Restrict SSH ingress to the owner's current IP; allow 80/443; keep relay port 8080 private.
4. Use OCI Cloud Shell in the browser to SSH into the VM and run the installer from this repository:
   `curl -fsSL https://raw.githubusercontent.com/damianwalus3-jpg/moneyball-global/main/services/api-football-egress/setup-oci.sh -o setup-oci.sh && sudo bash setup-oci.sh`
5. Installer prompts for relay hostname, certificate email, existing API-Football Pro key and a new random bearer token. Enter them only into the VM's trusted terminal; never send them in ChatGPT or commit them.
6. Verify `https://HOSTNAME/healthz` returns `ok:true`.
7. In Cloudflare Worker production secrets set `API_FOOTBALL_PROXY_URL=https://HOSTNAME` and `API_FOOTBALL_PROXY_TOKEN` to the generated token. Keep existing API_FOOTBALL_KEY as rollback. No secret values in GitHub.
8. Verify production health reports `api_football_transport=dedicated_egress`, then run one controlled API-Football scan. Stop on any rate-limit response; do not loop/retry manually.

## Remaining work after provisioning
- Confirm next scheduled result-sync run has API-Football transport `dedicated_egress` and no network-level 429.
- Confirm TheSportsDB cooldown persists across scheduled runs and resumes after expiry without repeat hammering.
- Verify a post-deploy run confirms Romania mapping is no longer unmapped.
- Malta FA Trophy is still unmapped; add only after an exact provider competition identifier is verified. Guessed ESPN slugs returned HTTP 400; do not map the Premier League slug `mlt.1` to the cup.
- Audit due-match backlog by provider/date and classify every remaining item (future, unsupported competition, provider unavailable, source disagreement, no exact match). Keep unconfirmed results out of settlement.
- Do not claim 100% synchronization: no external provider offers guaranteed complete coverage, and free relay is best-effort (OCI may reclaim idle Always Free instances).

## Safety invariants
- Never weaken two-source score/status agreement.
- Never settle from a single unconfirmed source.
- Never use fuzzy team/time matching to force a result.
- Preserve idempotent settlement, coupon/bankroll integrity, and cooldowns.
- Do not raise project completion percentage without a verified project-wide denominator and production acceptance evidence.
