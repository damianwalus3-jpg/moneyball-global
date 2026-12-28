# CP-COUPON-PAGE-MAIN-PREDICTIONS-503-2026-12-28

## User evidence
- Android screenshot from Moneyball → Mecze showed generator failure:
  `Nie udało się odczytać danych zakładki Kupony. Etap diagnostyczny: load_today_predictions_main.`
- The error stage identifies the operational main D1 prediction read in `server/routes/api/d1/coupon-page-data.get.ts`.

## Code path and correction
- Before the fix, `selectTodayPredictions` executed two SQL round trips for each match-ID chunk:
  1. `SELECT id FROM predictions WHERE owner_id = ? AND match_id IN (...)`
  2. `SELECT * FROM predictions WHERE owner_id = ? AND id IN (...)`
- The endpoint also ran the main coupon-linked prediction read and main current-match prediction read concurrently, together with the independent A/B prediction-shard reads.
- New helper: `server/utils/d1-coupon-predictions.ts`.
- Current-match predictions are now fetched directly in one statement per chunk:
  `SELECT * FROM predictions WHERE owner_id = ? AND match_id IN (...)`.
- This uses the existing composite index `predictions_owner_match_idx(owner_id, match_id)`; no migration was needed.
- The operational DB reads are serialized: linked predictions first, current/today+tomorrow predictions second. Independent A/B shard reads remain parallel.
- All rows for each eligible match are still returned; no LIMIT or prediction filtering was added. Owner scoping remains explicit.
- The old intermediate ID-only lookup was removed from this endpoint.

## Regression tests
- Single direct owner/match query replaces the two-step ID lookup.
- Empty and duplicate match IDs are normalized without losing owner scope.
- Query chunks remain within D1's 100-bound-parameter limit including owner_id.

## Release
- PR #731 merged to main: https://github.com/damianwalus3-jpg/moneyball-global/pull/731.
- Merge commit: `62474701bb931e194cb4ed0015d69975ec13f5d3`.
- Exact-head CI #4305: SUCCESS — 1,588 tests across 133 files, TypeScript, build, Cron validation and Wrangler dry-run all passed.
- Post-merge CI #4306: SUCCESS.
- Cloudflare deploy #1974: SUCCESS.
- Production D1 health after deployment: `ok=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds each `31/31` migrations with no missing tables.

## Preserved behavior
- Prediction rows, model versions, market probabilities and coupon eligibility remain unchanged.
- Coupon history, coupon records, wallet, stake, payout and settlement are not modified.
- No D1 migrations or data rewrites were required.
- The scan still reads both today and tomorrow's eligible European fixture predictions.

## Remaining Android acceptance
- Production build and health are verified.
- A fresh authenticated Android read of `/api/d1/coupon-page-data` is still required; this session cannot access the user's private browser session.
- User should reload normally (preserve local storage and API-Football key), open Mecze and let the existing generator retry once.
- If the page succeeds but no coupon qualifies, that is not an error: all current model/history/odds/EV gates remain active.
- If another diagnostic stage appears, preserve it and follow that stage rather than disabling quality gates.

