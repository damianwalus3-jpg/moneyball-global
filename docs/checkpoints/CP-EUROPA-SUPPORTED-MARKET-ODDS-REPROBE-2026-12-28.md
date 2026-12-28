# CP-EUROPA-SUPPORTED-MARKET-ODDS-REPROBE-2026-12-28

## Scope
EUROPA only. GLOBAL fixture-odds probe eligibility is intentionally unchanged. No production D1 data, saved coupons, predictions, bankroll, settlements or API secrets are modified.

## Screenshot diagnosis
The 2026-12-28 Android screenshot showed that the coupon generator was checking types but then reporting `Brak świeżego potwierdzonego kursu` for TADZIA, with zero qualifying types for MAIN, JACKPOT, MEGA and TADZIA. The JACKPOT calibrated probability floor of 80% is intentional under JACKPOT PRIME and was not changed.

## Root cause
The device-side API-Football fixture-odds fallback considered a fixture covered when the date-wide odds response had any bookmaker row with an update timestamp inside six hours. It did not check whether the bookmaker row contained a valid price on a market/selection the D1 importer can map. A fresh response containing only unsupported markets (for example Asian Handicap or unsupported alternate goal lines) therefore suppressed the targeted `/odds?fixture={id}` retry. The later exact-market coupon gate correctly rejected the prediction because no usable quote had been saved.

## Implementation on PR #721
- Extracted API-Football market/selection mapping into `src/lib/api-football-odds-mapping.ts`.
- The same pure mapper is now used by the browser-side probe decision and authenticated D1 odds ingestion, preventing mapping drift.
- EUROPA counts an existing odds snapshot as covered only if the newest provider update contains a named bookmaker and at least one valid price on a supported mapped market/selection.
- If the newest EUROPA update has no supported usable price, the existing fixture-specific request fallback is allowed to try again, subject to the existing per-scan limit, daily/minute quota, and 3-hour per-fixture cooldown.
- Quotes from different provider update timestamps are not combined or re-stamped.
- GLOBAL retains its former bookmaker-row coverage check.

## Preserved safety and selection rules
- Six-hour freshness and explicit provider timestamps.
- Named bookmaker, valid odds, mapped market/selection, pre-match and unsuspended quote validation downstream.
- Team history >=10 verified results per team, model coverage >=55%, calibrated P >65% for ordinary coupon legs.
- MAIN odds >=1.40 and EV >=+3%.
- MEGA P >65% and EV >=+3%.
- JACKPOT PRIME exactly three distinct fixtures, effective P >=80%, EV >=+5% and combined odds 2.80–3.00.
- TADZIA requires three additional unique events and EV >=+5%.
- Fixed virtual stake €5; no live betting.
- No fallback to stale, unsupported, inferred or synthetic odds.

## Regression tests
- Shared mapping: 1X2, Double Chance, BTTS and supported whole goal lines.
- Reject Asian Handicap, unsupported quarter/alternate goal lines, unnamed bookmakers and invalid prices.
- Integration: a fresh Asian Handicap-only date-feed response triggers `/odds?fixture={id}`.
- Integration: a fresh supported Match Winner quote does not trigger an unnecessary fixture request.

## Verification
- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/721
- Moneyball CI run #4264 / run ID 52332455018: SUCCESS.
- Full Vitest suite: SUCCESS.
- Supabase Edge Function type-check: SUCCESS.
- TypeScript: SUCCESS.
- Production build: SUCCESS.
- Cloudflare Cron verification: SUCCESS.
- Wrangler Worker binding dry-run: SUCCESS.

## Release status
At checkpoint creation, PR #721 is open and code is not yet confirmed deployed to production. After merge, check the Cloudflare deployment workflow and verify the production Worker. Then run one authenticated EUROPA scan on the Android browser that already stores the user's local API-Football key. Do not request or expose the key. Confirm the fixture-probe diagnostics (candidate/attempted/returned/empty/cooldown/quota), exact mapped fresh quotes and the resulting persisted coupon read-back before claiming the screenshot issue is resolved in production.

## Outcome boundary
This is a provider-coverage retry fix, not proof of more available matches, improved hit rate, ROI or a guaranteed coupon. If the provider itself has no supported pre-match market for a fixture, the fixture must remain ineligible.
