# MONEYBALL — History control pool for approved unselected predictions

Date: 2026-12-18 (Europe/Brussels)

## Requested behaviour
The History page must separately follow model-approved picks that the user never selected into any coupon. They are a virtual control group, not real or virtual coupon stakes, and must never affect coupon finance or bankroll.

## Implementation
- The owner-scoped D1 history endpoint annotates each prediction with `included_in_coupon`, based on any matching `coupon_legs.prediction_id`.
- Membership is historical: once a pick appeared in any coupon leg, it remains selected for analysis even if that coupon was cancelled later. This matches the global Statistics endpoint semantics.
- History adds a separate section for accepted (`verdict = WYBRANY`) predictions that have never been included in a coupon.
- The section displays global total / pending / verified wins / verified losses / voids / hit rate from the existing authenticated D1 Statistics endpoint.
- It also shows hit-rate breakdown by market, and a searchable, filterable list of currently loaded prediction-history pages with model probability, stored odds and settlement verification state.
- A pick is considered won/lost for display only when the stored result is verified. Unverified settlement states are labelled separately.
- This pool does not register stakes, returns or bankroll movements. It is not mixed with settled coupons.

## Data and validation
- No database schema change or migration is required.
- Coupon membership reads are owner-scoped and chunked to stay within D1 bind limits.
- Added a unit test for membership annotation and the distinction between accepted picks included in coupons and accepted picks outside coupons.
- Full repository CI and Cloudflare Worker deployment must pass before claiming this feature is live.
- Signed-in Android visual smoke test remains a separate production check.
