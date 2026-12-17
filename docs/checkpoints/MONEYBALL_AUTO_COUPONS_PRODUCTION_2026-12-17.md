# MONEYBALL AUTO COUPONS — PRODUCTION DEPLOYMENT CHECKPOINT
Date: 2026-12-17

## Production deployment
- PR #158 merge commit `1c8b7f2fc0838178333b21fadc8374377f0af3f8` was deployed by Cloudflare workflow run #1309, conclusion SUCCESS.
- PR #159 merged as commit `f2af66e8da14967b72025221034a26add248e825`.
- PR #159 fixes a production-blocking mismatch: the D1 coupon API validates `request_id` as UUID, but the automatic coupon writer previously sent a non-UUID daily idempotency key.
- New helper `dailyCouponRequestId(dateKey, couponType)` creates deterministic UUIDv4-shaped IDs, unique by Brussels date and MAIN/MEGA/JACKPOT type. Invalid date keys are rejected.
- Unit tests cover UUID shape, stable per-day values, distinct coupon types and malformed date keys.

## Verified CI and deployment for PR #159
- Moneyball CI run #1995: SUCCESS.
- Vitest: 39 test files, 280 tests passed.
- Deno geographic/domestic scope, token, team normalization, result sync and odds validation tests passed.
- D1 import utilities, API-Football relay syntax, TypeScript check, build and Wrangler dry-run passed.
- Cloudflare deployment run #1310: SUCCESS.
- All 4 production D1 databases passed readiness verification:
  - main: ready, 8/8 migrations, no missing tables
  - predictions_a: ready, 8/8 migrations, no missing tables
  - predictions_b: ready, 8/8 migrations, no missing tables
  - odds: ready, 8/8 migrations, no missing tables
- Production health response confirmed `api_football_key_configured=true`, `schema_ready=true`, `auth_crypto_ready=true`.
- Production cutover and user-data migration remain false; do not imply user data was migrated.

## Coupon rules currently implemented
- Candidate probability strictly >65%.
- EV >= +3%.
- Active model version, European eligible match, scheduled future kickoff today in Europe/Brussels.
- Fresh, confirmed pre-match odds required.
- MAIN: 1 leg; MEGA: 3 legs; JACKPOT: 1–20 legs, combined odds target 2.80–3.00.
- Virtual stake: €5 per coupon.
- No repeated match within a generated batch, no match already used by active coupons, and no reuse of matches already used in today's automatic coupons.
- Partial daily sets can be retried by coupon type; deterministic request IDs protect against duplicate writes.

## Important limits / next validation
- Cloudflare Worker is deployed and D1 schema readiness is verified.
- A real authenticated end-to-end browser scan and coupon creation was NOT performed in this deployment check. It requires the user's existing browser session and local API-Football key; do not claim that actual coupons were created.
- Next: user opens the production app on Android, confirms API-Football key is saved in that browser, runs today's European scan, then checks Kupony for MAIN/MEGA/JACKPOT and €5 stakes. If the UI reports a coupon write error, capture exact message and inspect D1 endpoint response.
- Do not use TinyFish. Do not copy browser API key into repository or CI secrets.
