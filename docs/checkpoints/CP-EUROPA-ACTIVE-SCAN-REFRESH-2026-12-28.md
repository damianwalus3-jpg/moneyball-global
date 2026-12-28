# CP-EUROPA-ACTIVE-SCAN-REFRESH-2026-12-28

## Screenshot diagnosis
The Android report at 17:14 Brussels on 2026-12-28 showed:
- 50 fixtures discovered; only 3 still pre-match.
- The Europe history gate was ready for only 1 of those 3; 2 were blocked below the required 10 verified matches per team / 55% model coverage.
- 41 existing predictions had a newly refreshed, fresh quote snapshot, confirming the prior unsupported-market retry change was active for those selections.
- Only 1 candidate remained after the model/history/kickoff/duplicate gates. Its fresh price was below MAIN's 1.40 floor; it also failed the applicable EV threshold. One candidate cannot fill MEGA/JACKPOT/TADZIA's required three distinct fixtures.
- No coupon write occurred. Based on these counters, this was an insufficient pre-match candidate supply / policy-gate result, not evidence of a D1 persistence failure.

## Previous production fixes confirmed
- PR #721 merged as `5945a063079364bbf4f83c9a373548918de897cb`; it fixes EUROPA targeted odds retry when the date feed contains only unsupported markets.
- PR #722 fixed Cloudflare PBKDF2 compatibility.
- Main CI #4268 passed and Cloudflare deploy #1957 passed. Production health after deployment returned `ok=true`, `auth_crypto_ready=true`, `password_hash_iterations=100000`; all four D1 databases were ready at 31/31 migrations with no missing tables.
- The browser-local API-Football key remains local and is not exposed or moved into source.

## Change in this branch
Branch: `fix/europe-active-scan-refresh-3h-20261228`.

- Adds a three-hour refresh cadence for the full EUROPA fixtures/odds scan while the authenticated Matches page is open.
- Keeps the initial daily full scan behavior when no current EUROPA scan exists.
- Uses the nested `europe_scan_today` status and timestamps as the authoritative EUROPA cadence clock, even when GLOBAL is the latest overall scan.
- A running scan has a ten-minute lease before the browser may resume it.
- A one-slot ref prevents duplicate automatic scans in the same three-hour window. Manual scan attempts mark the current slot to avoid a second automatic request.
- Keeps the optional team-history continuation separate at its existing 15-minute cadence.
- Reuses the existing browser API-Football key, cursor, per-minute/daily quota checks and cooldown protections. It does not add a backend cron or run while the browser is closed.
- Changes only daily-scan policy helper, its tests and the authenticated matches page.

## Preserved rules
- EUROPA only; GLOBAL scan cadence and coupon behavior are untouched.
- No change to probability calibration or floors, EV gates, bookmaker/quote verification, six-hour quote freshness, pre-match status, history minimum, model coverage, distinct match requirements, MAIN odds 1.40, Jackpot P 80% / EV +5%, MEGA/TADZIA 3-leg requirements or €5 virtual stake.
- No synthetic odds, no stale quote use, no forced coupons, no historical D1 coupon, prediction, wallet or settlement rewrites.

## Expected behavior
With EUROPA selected and the authenticated Matches page active, the browser checks once per minute whether a new full scan is due. It does not request another scan until three hours after the last completed EUROPA scan. After a successful refresh, the existing coupon generator is invoked and continues to apply the unchanged independent eligibility and D1 write checks. With the browser closed, no client-side refresh occurs. A refresh later in the day cannot recover fixtures that already kicked off; the first scan should therefore happen before the day's matches start.

## Verification and release
- Unit regression tests added for initial scan, three-hour boundary, duplicate protection, stale-running resumption and independence from a more recent GLOBAL scan.
- PR and CI are pending at checkpoint creation.
- After merge, check the exact-head Cloudflare deploy workflow and public Worker health.
- Android acceptance remains required: keep the signed-in `/mecze` EUROPA page open through a refresh boundary, confirm one refresh occurred without a duplicate, inspect fresh quote and pre-match counters, and verify any persisted coupon IDs and legs are read back from D1. No improvement in coupon count, hit rate or ROI is claimed without that evidence.
