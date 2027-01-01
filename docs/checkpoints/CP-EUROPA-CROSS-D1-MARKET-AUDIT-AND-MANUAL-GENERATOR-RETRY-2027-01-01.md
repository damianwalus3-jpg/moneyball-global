# CP — EUROPA cross-D1 odds audit and safe generator retry — 2027-01-01

## User evidence

Android screenshot after the historical-quote coupon-generator patch was deployed:
- The EUROPA market-movement panel displayed `AUDYT NIEDOSTĘPNY`.
- Coupon-type diagnostics displayed 0 evaluated and 0 eligible for MAIN, MEGA, JACKPOT and TADZIA.
- The user still could not see a coupon in the Coupons page.

## Confirmed technical issue

The endpoint `server/routes/api/d1/market-odds-audit.get.ts` queried the `ODDS` D1 binding and attempted:
`provider_odds_observations JOIN matches`.
The application architecture stores fixture metadata in operational `DB` D1 and immutable market snapshots in the separate `ODDS` D1 binding. A cross-binding SQL join is not supported. The endpoint therefore could return `MARKET_ODDS_AUDIT_QUERY_FAILED`, which the UI previously collapsed into the generic `AUDYT NIEDOSTĘPNY` badge.

## Changes on this branch

1. Added `server/utils/d1-market-odds-audit.ts`:
   - Read the selected owner's match metadata for the Brussels date from operational D1.
   - Read `LIVE_OBSERVATION` rows from ODDS D1 separately, filtered by owner and exact match IDs.
   - No cross-database SQL join.
   - Chunked match IDs to 99 per query (owner ID is the 100th binding).
   - Idempotent reads use the existing D1 7429-only retry helper.
   - Join metadata in application memory and return at most the requested observation limit.
2. Updated `market-odds-audit.get.ts` to call the two-stage reader and validate request origin.
3. Added unit coverage for separate bindings, empty-day behavior, D1 parameter chunking and stable sort/limit across chunks.
4. Made the audit panel say `BŁĄD ODCZYTU` rather than generic unavailable when a query fails and display the diagnostic error string. A successful empty result remains `0 obserwacji`, which is distinct from an endpoint failure.
5. Added a `Ponów ocenę z D1` action to the EUROPA generator report. It deliberately re-runs coupon selection using existing D1 data and bypasses only the local same-fingerprint suppression; it does not re-run the paid API-Football scan or the optional history importer. The normal coupon writer remains responsible for all price, evidence, calibration, EV, duplication and persistence checks.

## Safety and scope

- No changes to the minimum verified history, 55% model coverage, calibrated probability or EV thresholds.
- No synthetic odds, EV, bookmaker availability, AKO or payout.
- Historical observations remain labelled as historical and revalidated against exact immutable D1 IDs by the authoritative coupon writer.
- GLOBAL and EUROPA JUTRO scan/generation paths remain unchanged.

## Verification required

- Branch CI must pass unit tests, TypeScript, app build, Worker build and Wrangler dry-run.
- Production Worker deployment must succeed before the new audit and manual retry button are considered live.
- The authenticated Android user must press `Ponów ocenę z D1` once after deployment. Confirm the result report, coupon ID, and all saved legs by D1 read-back before claiming the user has a coupon.
- If the report still shows zero candidates, use its gate counts and precise error to identify the next failing eligibility predicate; do not lower quality thresholds to force a coupon.
- Do not adjust whole-project completion percentage based solely on this repair.
