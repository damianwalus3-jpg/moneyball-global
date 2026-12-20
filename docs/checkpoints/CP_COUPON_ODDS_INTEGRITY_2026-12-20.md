# MONEYBALL — coupon odds integrity and probability/EV visibility
Date: 2026-12-20 (Europe/Brussels)

## Trigger
The authenticated Android screenshots showed coupon headers whose displayed AKO values appeared inconsistent with the visible saved leg prices:
- MEGA #2: displayed AKO 2.08 versus visible leg prices 1.30, 1.34 and 1.76 (product approximately 3.066).
- MEGA #1: displayed AKO 2.82 versus visible leg prices 1.72, 1.23 and 1.30 (product approximately 2.750).

The screenshots alone do not prove which persisted database column or row is inconsistent. The display previously preferred stored coupon-level AKO over recomputing from saved coupon-leg odds and did not reveal a mismatch.

## Changes
- Added a read-only integrity calculation comparing stored `combined_odds` / `total_odds` with the product of all available persisted coupon-leg prices.
- The Kupony screen now displays a warning when the stored AKO and saved leg prices differ materially. It does not rewrite coupon rows, historical stake, payout or settlement.
- Each leg now displays the saved model probability and EV recalculated from that probability and the saved coupon-leg price, making the P > 65% and EV >= +3% gates auditable on the coupon screen.
- Missing probabilities or prices remain explicitly unavailable. No default, synthetic or inferred values are shown.
- The existing accepted bookmaker policy remains unchanged: the user approved any named API-Football bookmaker on 2026-12-17, with the exact bookmaker/provider displayed.

## Tests
- Matching stored AKO and three saved legs.
- Mismatched AKO and saved leg product.
- Incomplete leg prices.
- EV calculation at saved odds, including invalid/missing inputs.

## Explicit non-changes
- No prediction probability, model, Poisson or coupon selection rule changed.
- No bookmaker source acceptance policy changed.
- No existing coupon, coupon leg, result, settlement or bankroll record was modified.
- No hit-rate or profitability improvement is claimed.

## Verification and deployment — completed 2026-12-20

- PR #351 merged into `main`: https://github.com/damianwalus3-jpg/moneyball-global/pull/351
- Feature commit: `fbea17fd98244ff4338a37e6a2d9e9521bac771f`.
- Merge commit: `ebbdd2e5d41de3e517b5bdf26251a104526fa773`.
- PR CI #2748 and post-merge Main CI #2749: SUCCESS. Tests, TypeScript, production build, generated Cron handler check and Wrangler Worker bindings dry-run all passed.
- Cloudflare Deploy #1540: SUCCESS. Worker deployment, read-only production SQL smoke tests and health verification completed.
- Production Worker version: `1dbab053-802a-4e02-b5f9-4c41fae7c5e5`.
- Production URL: https://moneyball-global.damianwalus3.workers.dev
- All four production D1 databases (main, predictions_a, predictions_b, odds) verified ready with 16/16 migrations and no missing tables.

### Remaining authenticated verification
The updated Kupony screen is deployed, but the user's signed-in Android session has not yet been refreshed against this version. Refresh the app and inspect the MEGA cards:
- the per-leg P and EV should now be visible where saved probability exists;
- if the saved AKO differs from the product of saved leg prices, the card should show **NIEZGODNOŚĆ KURSÓW** with both values.

This release does not rewrite or repair existing production coupon rows. It makes inconsistencies visible; any underlying D1 data correction requires a separate read-only diagnosis and an explicit, narrowly scoped repair. No model hit-rate or profitability improvement is claimed.
