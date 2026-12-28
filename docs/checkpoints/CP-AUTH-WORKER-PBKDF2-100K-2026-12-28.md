# MONEYBALL GLOBAL — Cloudflare PBKDF2 login fix checkpoint

Date: 2026-12-28 (Europe/Brussels)

## Confirmed production root cause

The production synthetic end-to-end login test isolated the failure to Cloudflare Workers WebCrypto. The previous application configuration requested PBKDF2-SHA256 with 120,000 iterations. Cloudflare's Worker runtime rejected the derivation with:

`NotSupportedError: Pbkdf2 failed: iteration counts above 100000 are not supported (requested 120000).`

Production D1 was independently verified to store the exact generated password hash and salt. The Worker then failed before comparing the hash, so this was not D1 corruption, account lookup, origin validation, rate limiting, or session insertion.

## Fix delivered

PR #722 merged to main as commit `c1a56c121825da305764aa4c4a2c86fbe44b8968`.

- Password hashing and verification now use 100,000 PBKDF2-SHA256 iterations, the maximum supported by this Worker WebCrypto implementation.
- `PASSWORD_HASH_ITERATIONS` is exported and guarded by a unit test so the configured value cannot silently exceed the Cloudflare ceiling.
- `/api/d1/health` now reports `password_hash_ready`, algorithm and iteration count; production health also fails readiness if the configured count is above the Worker ceiling.
- The production deploy workflow checks the supported policy and continues to run a synthetic-account end-to-end login test.

## Verified production acceptance

Cloudflare deployment run #1957 (`52334105890`) completed SUCCESS on commit `c1a56c121825da305764aa4c4a2c86fbe44b8968`.

The deploy's final synthetic password-login test reported:
- synthetic credentials generated and validated: 5 fields, valid email, password length 43;
- D1 stored the exact generated hash and salt;
- password login response: HTTP 200;
- password verification and D1 session insertion: PASS.

The synthetic test user is removed by the workflow's EXIT cleanup trap. No real user password, hash, salt, owner row, bankroll, coupon, prediction, match, or result row was changed by the acceptance test.

All four production D1 databases were verified ready with 31/31 migrations and no missing tables. The migration/cutover status remains unchanged; do not imply production cutover or full user-data migration.

## Security and remaining acceptance

The 100,000-iteration setting is a Cloudflare compatibility compromise. It is below OWASP's current PBKDF2-HMAC-SHA256 recommendation of 600,000 iterations. Do not describe it as equivalent to that recommendation. A longer-term improvement is to move password authentication to the existing hosted identity provider while retaining D1 for Moneyball data and application sessions, or to use a runtime that supports an appropriately stronger password KDF.

The synthetic production test proves the Worker can verify the configured hash and create a D1 session. It does not by itself prove the real owner's stored password state or a real Android browser session. The remaining user-device acceptance is to open the deployed Moneyball app on Android and sign in. If the account still returns `PASSWORD_SETUP_REQUIRED`, use the one-time owner activation/recovery flow; do not re-run database migrations or alter user records manually.

## Runtime boundaries

- PBKDF2-SHA256: 100,000 iterations.
- Salt: existing random 16-byte salt encoding unchanged.
- Password length: 12–128 characters.
- Session: existing HttpOnly, Secure, SameSite=Lax D1 session cookie; 30-day expiry.
- Production D1 schema and all four databases unchanged.
