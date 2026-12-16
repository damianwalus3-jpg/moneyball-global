# Supabase egress restriction recovery — 2026-12-16

## Confirmed incident

The production MONEYBALL GLOBAL 2.0 recovery screen returned the Supabase platform message:

`Service for this project is restricted ... exceed_egress_quota`.

The configured Supabase organization is currently on the Free plan. The project itself reports `ACTIVE_HEALTHY`; that status does not mean API requests are permitted while an organization-level usage restriction is active.

Supabase logs for 2026-12-16 confirmed HTTP 402 responses from:
- Auth OTP endpoint used by the passwordless access-recovery flow.
- `moneyball-predict` scheduled function.
- `moneyball-results-sync` scheduled function.
- `moneyball-free-feed` scheduled function.

The log sample shows requests were rejected with 402. It does not expose a full usage breakdown, so it does not prove which endpoint or resource consumed the quota.

## Application changes in this branch

- Added common detection for Supabase egress quota restriction errors.
- Recovery page now explains the platform restriction in Polish and links to the Supabase dashboard instead of showing the raw backend error.
- Database errors now surface a clear quota-specific message.
- Reduced automatic browser refreshes:
  - Dashboard summaries and selected picks: every 2 minutes.
  - Coupon finance: every 2 minutes.
  - Coupon and match page data: every 5 minutes / 15 minutes respectively.
  - Match lists retain the 15-minute refresh cadence.
  - Hidden tabs no longer trigger polling, and refetch-on-focus is disabled for high-payload reads.
- No database schema, owner IDs, authentication policy, RLS policy, stored match, prediction, coupon, or bankroll data were changed.

## What code cannot fix

A client-code deploy cannot restore an organization-level Supabase service restriction. The organization owner must open Supabase Dashboard → Organization Settings → Usage and Billing and review the quota breakdown.

For an organization on Free, the documented immediate remedy is upgrading to Pro. Otherwise, access can return after the next quota refill only when all relevant organization quotas are back within their limits; the platform may take a short time to remove the restriction after reset.

The passwordless recovery email cannot be sent while the Auth endpoint is returning HTTP 402. Existing database records are not deleted by the usage restriction.

## Verification boundary

Unit tests and CI verify the application changes. Final production Auth/database recovery still requires Supabase to lift the usage restriction, then a real-device sign-in/recovery check.
