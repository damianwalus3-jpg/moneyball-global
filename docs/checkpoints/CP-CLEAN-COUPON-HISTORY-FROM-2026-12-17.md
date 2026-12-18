# Clean coupon history from 17 December 2026

Date: 2026-12-18 (Europe/Brussels)

## Requested history policy

- Coupon history starts at 2026-12-17 00:00 in Europe/Brussels (2026-12-16T23:00:00.000Z).
- Keep only coupon types MAIN, MEGA, JACKPOT and TEST from that instant onward.
- Delete coupons created before the boundary, plus every EXTRA and every raw type shown by the app as INNE/OTHER regardless of date.
- New EXTRA coupon creation is blocked in both the D1 write parser and the legacy coupon save validator.

## User-facing changes

- The Kupony page is now a clean coupon history view: status filters, stored event/odds details, combined AKO, stake and gross return.
- Removed scan-analysis and approved/rejected-prediction panels from the Kupony history screen.
- Removed EXTRA and INNE coupon filters and cards from coupon history statistics.
- The separate prediction decision history and underlying analysis data remain unchanged.

## Data safety

- Cleanup is authenticated and scoped to the current D1 session owner.
- Exact cleanup scope is previewed before execution and requires a separate destructive confirmation.
- The operation detaches bankroll_transactions.coupon_id for the removed coupons, preserving ledger rows, amounts, transaction types, timestamps, notes and balance_after.
- coupon_legs are removed through the existing coupons foreign-key ON DELETE CASCADE.
- No predictions, matches, match_results, scans, odds, or D1 schemas are deleted/changed.
- Cleanup does not run during deployment or CI; it runs only after the user confirms inside the app.

## Validation

- Unit tests cover the CET boundary, preserved coupon types, removed types and deduplicated cleanup preview.
- Full Moneyball CI, TypeScript, build, Wrangler dry run, Cloudflare deployment and production D1 health must pass before declaring the code live.
- The actual data cleanup is only complete after the authenticated endpoint reports its result.
