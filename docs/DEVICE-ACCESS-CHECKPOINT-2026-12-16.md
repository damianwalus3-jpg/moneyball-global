# MONEYBALL GLOBAL — automatic device access checkpoint (2026-12-16)

## Scope
- Repository: damianwalus3-jpg/moneyball-global
- Production branch: main
- Production Worker: https://moneyball-global.damianwalus3.workers.dev/
- Supabase project remains: gzgeklcukrclgwbsmbsp (eu-west-1)
- This change did not create or alter Supabase tables, policies, RLS or Auth users.

## Implemented and merged
- PR #78 merged as commit bb20077ca117105d8d409ad99389427dbb63f139.
- Root route now forwards directly to /panel.
- Existing Supabase localStorage session continues to use storage key moneyball-auth with persistSession and autoRefreshToken enabled.
- App shell no longer exposes sign-out controls, preventing accidental loss of the device session.
- The previous password/signup page at /login is replaced with passwordless recovery for the existing email account only (shouldCreateUser=false).
- The account email is remembered locally as a convenience hint; no password or privileged API key is stored.
- Unit tests cover the remembered email helper.

## Verification
- PR CI run 49752035368: success — geographic/source tests, app tests, TypeScript and production build all passed.
- Cloudflare deploy run 49752209229: success — Build for Cloudflare Workers and Deploy to Cloudflare Workers both passed.
- Production root URL now resolves to /panel.
- Production /login now returns the new recovery-page title and copy (“Przywróć dostęp”), not the previous password-login copy.
- Unauthenticated /panel requests remain blocked, as expected for owner-scoped private data.
- No public data access, owner_id reassignment or service-role key exposure was introduced.

## Remaining real-device check
- The email magic-link was not sent or clicked as part of this deployment. The UI uses the existing /panel redirect already present in the former signup flow, but end-to-end email delivery and the click-through still need to be verified.
- A signed-in Android-device click-through was not observable from this environment. On the user's device, open the production Worker; with the previously persisted session, it should enter the panel without a login prompt.
- If device storage is cleared or the user moves to another browser/device, the recovery page requires the account email and one-time email link.

## Security constraint
Do not make the app unauthenticated/public and do not weaken owner-scoped RLS. A total public bypass would expose or allow modification of private predictions, matches, coupon history and bankroll data. Keep the existing Supabase account as the data owner.
