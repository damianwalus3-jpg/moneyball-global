# MONEYBALL GLOBAL — D1 password authentication checkpoint

Date: 2026-12-16 (Europe/Brussels)

## Delivered and deployed

The old D1 recovery login required MONEYBALL_OWNER_SETUP_CODE for both initial activation and every later sign-in. This contradicted the documented password-login design and exposed a long-lived Worker secret to routine sign-in.

PR #99 was merged to main on 2026-12-16 as commit `cc6b2a7d3c98964af67c77208efdba2295c53a17`.

Verified release runs on that exact main commit:
- Moneyball CI run `49846790755`: SUCCESS.
- Cloudflare deployment run `49846790903`: SUCCESS.
- Deployment steps `Deploy to Cloudflare Workers` and `Verify all four production D1 databases and seven migrations`: SUCCESS.

## Production behaviour

- `POST /api/d1/auth/setup`: one-time owner activation. Requires the existing imported owner email, the Worker setup secret and a new 12–128 character password. It retains the imported owner UUID, stores a PBKDF2-SHA256 password hash with a random salt, and expires legacy key-only sessions before creating the first password-backed session.
- `POST /api/d1/auth/login`: verifies email + password using PBKDF2-SHA256. Normal login does not read or require the Worker setup secret.
- `POST /api/d1/auth/reset`: uses the Worker secret as a recovery factor, sets a new PBKDF2 password, expires existing sessions, and issues a new 30-day session.
- Sessions remain HttpOnly, Secure, SameSite=Lax cookies. Existing session storage and owner isolation are unchanged.
- Password hashing uses 120,000 PBKDF2-SHA256 iterations and a random 16-byte salt. Password length is 12–128 characters.
- Legacy `MONEYBALL_OWNER_KEY_AUTH_V1` markers are not accepted as passwords.

## Verification and boundaries

Production `/api/d1/health` was fetched after deployment and returned `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; all four D1 databases were ready, each with 7/7 migrations and no missing tables.

The same health response confirms:
- `api_football_key_configured=false` — API-Football odds import is not configured in the Worker yet.
- `production_cutover=false` and `user_data_migrated=false` — D1 is still the parallel-shard recovery backend, not a fully completed migration of all source data or all production workflows.

Code/test safety:
- No database migration or bulk data rewrite was required.
- No owner UUID, historical match, prediction, coupon, coupon leg, result or bankroll row is changed by the implementation.
- No production secret is in GitHub or chat. `MONEYBALL_OWNER_SETUP_CODE` remains stored only as a Cloudflare Worker Production secret.

## Remaining user-device verification

Open https://moneyball-global.damianwalus3.workers.dev/login on Android. For the first activation, enter the existing owner email, the saved Cloudflare setup key, and a new password (12–128 characters) twice. After activation, ordinary sign-in uses only email + password; the Cloudflare key is not needed for normal sign-in. Keep the saved key private for future password recovery.

End-to-end activation and password-only sign-in have not been independently observed on the user's Android device yet. Do not mark the entire app complete until this smoke test and the live odds-source workflow are verified.

## Related delivered odds fix

The ODDS-shard match-mirroring fix is merged on main as `b7c65da186e72714a7767299ac1b6983f65a1963` and deployed. Newly scanned match rows are mirrored into the separate ODDS D1 database before quote insertion, satisfying `provider_odds.match_id` foreign keys. Its CI, Cloudflare deployment and production D1 health checks passed.

Current remaining operational blocker: configure the approved provider secret `API_FOOTBALL_KEY` in the Cloudflare Worker Production environment (never send the key in chat), then confirm fresh Belgian bookmaker quotes are imported for a real current fixture before claiming automatic coupon generation is restored.

## Related production update — coupon write idempotency, 2026-12-16

PR #100 merged to main as `ef7a7e7e772dd773e24bb74efeef060c3edbd4b7`. A coupon preview now retains one stable idempotency key across an ambiguous network retry, preventing duplicate coupons and duplicate EUR 5 bankroll stake entries. The key is replaced only for a new preview and cleared after confirmed success or explicit preview reset.

Verification: PR-head CI `49864879727` SUCCESS; main CI `49865117465` SUCCESS; Cloudflare deployment `49865117450` SUCCESS. Deployed Worker version: `41936eb3-0295-4eb9-9b6e-903470a8a731`. Live health independently confirms `ok=true`, all four D1 databases ready, 7/7 migrations and no missing tables.

The original auth smoke-test and full migration limitations above remain unchanged. Production health still reports `api_football_key_configured=false`, `production_cutover=false` and `user_data_migrated=false`. No Android end-to-end coupon save/retry test has been performed yet.
