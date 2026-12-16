# MONEYBALL GLOBAL — Cloudflare D1 rescue backend checkpoint

Date: 2026-12-16 (Europe/Brussels)

## Goal

Build a parallel backend for MONEYBALL GLOBAL 2.0 on the already-existing Cloudflare D1 database. The purpose is to remove the app's dependency on the currently restricted Supabase HTTP APIs without losing owner-scoped records, coupon history or bankroll history.

## Confirmed infrastructure

- Existing production frontend remains on the Cloudflare Worker `moneyball-global`.
- Existing D1 database: `moneyball-global-db`, binding `DB`, region `WEUR` (Western Europe).
- D1 database ID is configured in `wrangler.jsonc`; it was created on 2026-11-15.
- Before schema expansion, D1 was practically empty (249,856 bytes; zero reads/writes recorded over the preceding 24 hours).
- Existing Postgres database size is approximately 803 MB.
- Supabase is currently returning HTTP 402 with `exceed_egress_quota`; the original database and data have not been deleted or altered.

## D1 schema migrations

The following migrations are present in `cloudflare/migrations` and were validated locally and applied remotely by the D1 rescue diagnostics workflow:

1. `0001_initial.sql` — app users/sessions, matches, predictions, coupons, legs, results, odds snapshots, bankroll, provider and feed tables.
2. `0002_moneyball_tracker_scan_state.sql` — Tracker categories/aliases/audit, Jackpot entries, prediction scan cursor/lease state, provider cache and missing compatibility columns.
3. `0003_d1_auth_rate_limits.sql` — hashed-IP/identity buckets for throttling owner activation and password login attempts.

Workflow:
- Run #1 / #2 confirmed the D1 database, applied the initial schema, and verified the expected tables.
- Run #3 applied the Tracker, Jackpot and scan-state additions.
- Run #4 applied D1 authentication attempt rate limits.
- Latest recorded successful D1 schema workflow: run #4, success.

## Parallel API currently in this branch

Nitro server routes are being added to the existing Worker with D1 bound as `env.DB`:

- `GET /api/d1/health` — read-only schema readiness; exposes no personal records.
- `POST /api/d1/auth/setup` — one-time owner activation. Requires a Worker secret named `MONEYBALL_OWNER_SETUP_CODE`; only the first owner can be initialized. If an imported owner row already exists with an empty password hash, the existing UUID is retained.
- `POST /api/d1/auth/login` — PBKDF2-SHA256 password verification and a 30-day HttpOnly/Secure/SameSite=Lax session cookie.
- `GET /api/d1/auth/me` and `POST /api/d1/auth/logout`.
- Owner-scoped reads: `GET /api/d1/dashboard`, `/api/d1/matches`, `/api/d1/coupons`, `/api/d1/bankroll`, `/api/d1/history`.

Password setup/login attempts use a D1 rate-limit table. The D1 API does not expose a public data-write endpoint. No Supabase service-role key is used.

## Important: not yet a production replacement

- No user or historical business rows have been imported to D1 yet.
- No frontend route has been switched from Supabase to D1.
- The current Supabase RLS policies and data remain unchanged.
- The D1 owner setup secret has not been configured.
- The old Supabase database remains the source of truth and rollback copy until data counts, checksums, coupon/leg relationships, results and bankroll balances match after migration.

Do not attempt the D1 owner setup before the import has preserved the original owner UUID. If the account is created early with a new UUID, historical `owner_id` links would not line up.

## Data migration plan

1. Obtain a consistent read-only export of required public tables from the original PostgreSQL database using a private database connection / backup route; do not use the restricted REST API.
2. Preserve the existing Supabase owner UUID in `app_users.id` and in all `owner_id` columns.
3. Import core rows in dependency order: user, scan runs, matches, predictions, coupons, coupon legs, results, odds snapshots, bankroll, Tracker, Jackpot, provider/feed/cache tables.
4. Compare per-table row counts, source UUIDs and finance/leg integrity against the PostgreSQL source before cutover.
5. The D1 free quota is 100,000 rows written/day, so batch the import across days if it exceeds the daily limit. Its 5 GB storage allowance is larger than the current 803 MB Postgres database, but actual imported size must be measured.
6. Only after matching row counts and a successful Android end-to-end check should the app UI be switched to D1. Keep the Supabase backend intact for rollback.

## Owner action that will eventually be needed

Before the first one-time D1 owner activation (after import), set a long random secret as the Worker variable `MONEYBALL_OWNER_SETUP_CODE` in Cloudflare Dashboard → Workers & Pages → `moneyball-global` → Settings → Variables and Secrets. Do not commit the value to GitHub. Once the owner password/session has been initialized, remove or rotate this setup secret.

## Current branch

`feat/cloudflare-d1-backend-rescue-20261216`

This branch is additive and is not the production branch. The current Supabase-backed app continues to run as before, subject to the external Supabase quota restriction.
