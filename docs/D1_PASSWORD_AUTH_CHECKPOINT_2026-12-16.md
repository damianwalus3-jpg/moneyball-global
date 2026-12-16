# MONEYBALL GLOBAL — D1 password authentication checkpoint

Date: 2026-12-16 (Europe/Brussels)

## Why this change exists

The deployed D1 recovery login used MONEYBALL_OWNER_SETUP_CODE for both initial activation and every later login. This contradicted the documented password-login design and meant the Cloudflare Worker secret was required for routine access.

## Proposed behaviour on branch

Branch: fix/d1-password-auth-20261216

- POST /api/d1/auth/setup: one-time owner activation. Requires the existing imported owner email, the Worker setup secret and a new 12–128 character password. It retains the imported owner UUID, replaces the legacy access marker/empty password fields with a PBKDF2-SHA256 password hash and random salt, and expires any sessions created by the legacy key-only login.
- POST /api/d1/auth/login: verifies email + password using PBKDF2-SHA256. Normal login does not read or require the Worker setup secret.
- POST /api/d1/auth/reset: uses the Worker secret as a recovery factor, sets a new PBKDF2 password, expires existing sessions, and issues a new 30-day session.
- Sessions remain HttpOnly, Secure, SameSite=Lax cookies. Existing session storage and owner isolation are unchanged.
- Password hashing uses 120,000 PBKDF2-SHA256 iterations and a random 16-byte salt. Password length is 12–128 characters.
- Legacy MONEYBALL_OWNER_KEY_AUTH_V1 markers are not accepted as passwords.

## Data and infrastructure safety

- No database migration is required.
- No D1/Postgres rows are bulk rewritten; only the owner's password hash/salt are set during the explicit activation or recovery request.
- No owner UUID, historical match, prediction, coupon, coupon leg, result or bankroll row is changed.
- No production secret is read into chat or committed.
- Existing Supabase source and all four D1 databases remain intact.

## Current implementation snapshot

The following files are changed on the feature branch:
- server/utils/d1-auth.ts — PBKDF2 hashing and verification helpers.
- server/routes/api/d1/auth/setup.post.ts — one-time activation with password.
- server/routes/api/d1/auth/login.post.ts — password-only sign-in.
- server/routes/api/d1/auth/reset.post.ts — setup-key-protected recovery.
- src/routes/login.tsx — separate activation, login and recovery screens.
- src/test/d1-auth.test.ts — password hash/verify, wrong-password, legacy-marker and length tests.

Key commits:
- be0c7f97ceafb34a68b4eff09e0463fcebdf3398 — PBKDF2 helpers.
- 501a521065061d7e089c551a6d9d20ddd6917419 — activation sets password.
- d89de359e2db67df046c3b2d509a3fe31fe8d24a — password recovery endpoint.
- 8b5b54268d87a21e4c7ff9595b87a4a0a069b5e4 — password-only login.
- 33022d4543d1e94c6c0fa270ecd89b9dfeecf89b — three-mode login UI.
- ab3f28039aafa8172bfe4fd36289cc3147209353 — PBKDF2 tests.
- 2be9ae6fea2d2338ef795a80332e715b7cce000e — expire legacy key-only sessions on first password activation.

## Release gate — not yet deployed

At checkpoint creation this change is on a feature branch only. Do not claim production password login is fixed until:
1. Full GitHub CI passes on the exact PR head SHA (tests, TypeScript, build, Worker dry-run).
2. The PR is merged to main.
3. Main CI and Cloudflare deployment both succeed.
4. Production /api/d1/health still confirms all four databases ready and migrations 7/7.
5. The owner completes the first activation or password reset on the Android browser using the existing Cloudflare secret, then confirms normal password-only sign-in.

The setup/recovery secret must remain stored only as a Cloudflare Worker Production secret. Never send it through chat, issues, code, or logs.

## Relation to the odds fix

The separate ODDS-shard match-mirroring fix is already merged on main as b7c65da186e72714a7767299ac1b6983f65a1963 and deployed successfully. Its production health check reported all four D1 databases ready with 7/7 migrations. This authentication work is separate and must pass its own release gate.