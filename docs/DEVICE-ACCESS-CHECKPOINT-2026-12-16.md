# MONEYBALL GLOBAL — automatic device access checkpoint (2026-12-16)

## Scope
- Repository: damianwalus3-jpg/moneyball-global
- Branch: feat/device-bound-auth-no-login-20261216
- Production Worker remains: https://moneyball-global.damianwalus3.workers.dev/
- Supabase project remains: gzgeklcukrclgwbsmbsp (eu-west-1)
- No production database migration or RLS change is part of this UI/session improvement.

## Security decision
The existing owner-scoped Supabase Auth account and RLS remain the source of truth. Do not remove authentication, expose anon/public table access, reassign owner_id values, or put a service-role key in the browser. App data includes private predictions, coupons, bankroll and history.

## Implementation in this branch
1. Root route goes directly to /panel.
2. Existing persisted Supabase session is retained (storage key moneyball-auth, persistSession and autoRefreshToken stay enabled).
3. Authenticated navigation remembers only the account email as a device-local hint for recovery.
4. App shell removes sign-out controls to avoid accidental loss of the persisted device session.
5. The old password/signup/forgot-password screen is replaced by a single passwordless magic-link recovery action. It uses shouldCreateUser=false and returns to /panel (the same redirect used by the previous signup flow).
6. A small unit test covers device-local email recovery storage.

## Important limit
A completely unauthenticated public app would expose or corrupt owner data. If browser storage is cleared or the user moves to another device, the private account still requires a one-time email link. This is a recovery path, not a daily login prompt.

## Verification required before production
- Bun tests, TypeScript, lint where applicable, production build and GitHub CI.
- Confirm the magic-link URL allowlist in Supabase Auth includes the production Worker origin and /panel redirect.
- Verify on the real Android device that opening the Worker directly reaches the panel and that refreshing the page preserves the session.
- Do not merge/deploy until all checks pass and passwordless email delivery has been verified.
