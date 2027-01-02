# EUROPA generator — paged D1 context after Worker resource termination (2027-01-02)

## User-visible incident

The user confirmed that the EUROPA scan finished, but the post-scan coupon generator failed with HTTP 503 at:

- Endpoint: `GET /api/d1/coupon-generator-context`
- Cloudflare Ray: `a738a0876f0dba58-BRU`
- Error: Worker exceeded CPU time or memory and was terminated.
- Result: the scan completed but the generator did not save coupons; the Coupons tab therefore had no new generated coupons.

## Root-cause risk confirmed in the code

The compact context endpoint still read the entire target-day/tomorrow fixture window (up to 500 matches) and all accepted model-version predictions from three D1 databases in one Worker invocation. The endpoint then normalized and serialized the combined working set. Its previous per-store ceiling was 10,000 rows, and the reads ran in parallel. Increasing the Worker CPU budget alone did not prevent the observed termination.

## Fix on branch

Branch: `fix/europa-generator-context-pagination-20270102`

- Split the target fixture window into deterministic pages of 20 matches, with a hard total cap of 500.
- Query the fixture window through two disjoint owner-scoped index paths: `matches_owner_kickoff_idx` for timestamped fixtures and `matches_owner_kickoff_date_idx` for legacy rows with a null kickoff timestamp.
- Restrict each generator-page prediction read to the exact fields consumed by candidate selection, calibration and market benchmark logic; retain every settlement status and all existing model-version filters.
- Limit the prediction working set to 1,500 rows per store per page. Fail closed if that cap is exceeded; do not silently truncate candidates.
- Serialize main/A/B prediction-store reads to avoid three simultaneous result sets in the Worker heap.
- Fetch the next page sequentially in the browser and merge by fixture/prediction ID before the existing ranking/calibration/gating logic runs.
- Load active/target-day coupon reservations, coupon legs and linked history once on the first page only; later pages carry only their own target fixtures and predictions.
- Preserve the full coupon-page path and its 10,000-row per-store cap. No coupon page history or finance behavior is intentionally changed.

## Invariants

No model probabilities, calibration profiles, Europe eligibility, 10/10 history gate, 55% evidence gate, odds selection, bookmaker selection, EV thresholds, MAIN/MEGA/JACKPOT/TADZIA composition, PAPER tracking, stake, bankroll or settlement logic is changed. No synthetic odds, coupons, EV or financial writes are introduced. Failed reads do not create partial coupons.

## Verification required

Run the repository CI (tests, TypeScript, build, Wrangler dry run), merge only after success, then verify the Cloudflare production deploy. Final authenticated Android verification remains necessary because the API-Football key is stored locally in the user's browser and cannot be invoked by the deployment pipeline. Resolution must not be claimed until one user-initiated EUROPA generator run returns a report and every saved coupon ID and leg is confirmed from D1.
