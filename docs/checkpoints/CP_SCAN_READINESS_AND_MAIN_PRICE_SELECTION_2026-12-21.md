# CP — scan readiness guard and MAIN odds-floor bookmaker selection

Date: 2026-12-21 (Europe/Brussels)

## User-visible production evidence

The user shared a scan for 9 fixtures with bookmaker odds pagination at 5/9. The UI correctly displayed that coupon generation should be deferred until odds download is complete. However, a second automatic trigger still ran the generator against the same partial scan and reported MAIN rejections, MEGA/JACKPOT/TADZIA shortages. The latest-scan effect previously invoked generation for both `completed` and `partial` scan status without checking persisted odds/history completion. `runAutomaticCouponGeneration` reserves an attempt key by scan ID, so a premature attempt could suppress the later complete-scan attempt.

## Root cause and changes

1. **Authoritative persisted scan readiness**
   - Added `server/utils/d1-scan-completion.ts` to parse the durable `scan_runs.notes` markers:
     - `kursy strony: X/Y (częściowo|pełne)`
     - `history_complete=true|false`
   - `GET /api/d1/scan/latest` now returns `automatic_coupon_generation_ready`, odds completion, history completion and pagination counts.
   - The secondary latest-scan effect in `src/routes/_authenticated/mecze.tsx` now starts generation only when status is `completed` and the server-computed readiness flag is exactly `true`.
   - The direct scan-response trigger retains its existing `canGenerateAutomaticCouponsAfterScan` guard.
   - This allows the resumed final odds page to trigger generation for the same scan ID, while preventing an early run on pages 5/9.

2. **MAIN bookmaker quote selection**
   - `findCurrentProviderCouponQuote` now passes a MAIN minimum-odds floor of 1.40 into the D1 quote selector.
   - `selectFreshCouponQuoteForExpectedValue` first searches current quotes at/above the MAIN odds floor, preserving preferred bookmaker tiers among those eligible quotes.
   - If no fresh quote reaches 1.40, it retains the normal preferred fresh quote so the authoritative server still returns the explicit `MAIN_ODDS_BELOW_MINIMUM` rejection. It does not weaken the MAIN floor or EV threshold.
   - MEGA/JACKPOT/TADZIA quote selection is unchanged.

## Regression tests

- Scan readiness: 5/9 pages is not ready; 9/9 with history complete is ready; incomplete history and partial scan status block generation; older notes remain compatible; inconsistent page counts fail closed.
- MAIN quote selection: a preferred Bwin price below 1.40 no longer hides a qualifying Unibet/fallback price at or above 1.40; when every fresh price is below 1.40, the preferred low price remains available for an explicit rejection.

## Preserved

No change to the MAIN odds minimum 1.40, standard EV +3%, calibrated P>65%, JACKPOT P>=75% per leg / EV +5% / 3–20 legs / AKO 2.80–3.00, European senior men's scope, freshness rules, no repeated fixtures or €5 virtual stake.

## Release state

- Branch: `fix/coupon-complete-scan-readiness-main-odds-20261221`
- Full CI and Cloudflare production deploy pending.
