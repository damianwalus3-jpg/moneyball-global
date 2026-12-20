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

## Verification status
Pending branch CI and review. A passing build is not proof that the user's production D1 coupon rows have been repaired; the new warning is intended to expose the discrepancy on the next deployed read.
