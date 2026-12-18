# MONEYBALL — current coupon odds validation checkpoint

Date: 2026-12-18 (Europe/Brussels)

## Scope
- Repository: `damianwalus3-jpg/moneyball-global`
- Production base: `main`
- Feature branch: `fix/current-quote-validation-for-coupons-20261218`
- Purpose: separate immutable historical prediction odds from the fresh price used to create a new coupon.

## Changes in this branch
- Keep the first confirmed pre-match price in the prediction record unchanged as the historical decision snapshot.
- Before a new coupon is persisted, query the owner-scoped ODDS D1 database for the exact `match_id + mapped_market + mapped_selection`.
- Accept only a named-bookmaker pre-match quote with a valid price and fresh capture, provider poll and provider price timestamps; reject stale, future, suspended, fair-market, unmapped or incomplete quotes.
- Prefer the explicit manual quote path only when its saved source URL and capture time still pass the existing strict manual validation.
- Recalculate +3% EV using the fresh quote, not the old immutable prediction price.
- Store the actual price in `coupon_legs.odds` and calculate coupon combined odds / gross potential return from those values.
- Append bookmaker, provider and capture-time evidence to coupon notes so the accepted coupon price can be audited without overwriting the prediction snapshot.
- Revalidate JACKPOT combined odds against 2.80–3.00 using the prices actually saved; the client retries with another candidate if rejected.
- The automatic package retry recognizes the two new safe rejection reasons.

## Data safety
- No database migrations.
- No historical prediction, coupon, coupon leg, result or bankroll row is rewritten.
- No stake, probability threshold, EV threshold, fixture scope, result source or settlement rule is weakened.
- Existing €5 virtual stake and current atomic/idempotent coupon write path remain in place.
- An existing idempotency receipt is still returned unchanged; it is not repriced or replayed as a new coupon.

## Validation status
- Added unit tests for fresh-quote selection, D1 integer suspension normalization, timestamp completeness, stale/future prices, fair-market rejection and bookmaker-independent newest-price selection.
- PR #280: https://github.com/damianwalus3-jpg/moneyball-global/pull/280 — open, not merged; production main remains unchanged.
- Functional code head `dbe0da79d17b4c509aeb7a7afedef6b038a4a71a` passed Moneyball CI run `50266439739`: SUCCESS.
- Verified in that run: 62/62 Vitest files, 526/526 tests, all Deno checks, Supabase Edge Function type-check, TypeScript, production build, generated Cron verification and Wrangler Worker binding dry-run.
- The checkpoint-only documentation update is separate from the verified functional code head.
- Cloudflare production deployment and authenticated Android coupon creation are still pending; no claim of production verification is made.
- Do not mark production behavior verified until CI, Worker deployment and one authenticated Android coupon creation are confirmed.
