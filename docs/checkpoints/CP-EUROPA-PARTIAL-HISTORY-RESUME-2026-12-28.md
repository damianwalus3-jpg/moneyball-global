# CP — EUROPA partial history resume and coupon continuation

Date: 2026-12-28 (Europe/Brussels)

## Scope
EUROPA only. No GLOBAL code, data, settings, coupon history, bankroll, or settlement changes.

## Production behavior found
The daily EUROPA scan now requests the optional per-team API-Football history batch, but that batch can be partial when the provider quota only permits some team lookups. The browser caches completed team histories, so a later scan can request only teams still missing. Before this change, the page did not automatically resume that partial batch after a completed scan or a page reload.

A second all-or-nothing behavior also prevented coupon generation whenever the optional browser history batch was incomplete. That was unnecessarily broad: each EUROPA prediction already stores the actual verified home/away history counts and model coverage, and the candidate/coupon writer independently rejects anything below 10 verified prior matches per team or 55% model coverage.

## Changes
- Persist a same-Brussels-day EUROPA history continuation marker in browser local storage.
- Resume partial history automatically on page entry and every 15-minute slot while EUROPA is active, only when the local API-Football key is saved and the user has not disabled EUROPA history.
- Reuse the existing per-team browser cache, so subsequent batches focus on teams not already fetched.
- Stop same-day continuation when the provider reports zero remaining daily quota or a permanent authentication/plan error; the next daily scan can resume after quota renewal.
- Clear the marker when the history batch completes.
- Permit the automatic coupon generator to attempt partial eligible output even if this optional supplement is incomplete. The authoritative candidate and coupon writer gates remain unchanged and still enforce 10 verified matches per team, 55% model coverage, calibrated probability >65%, fresh confirmed prematch quote, EV >=+3%, and the €5 virtual stake.

## Preserved
- No thresholds lowered.
- No stale or unconfirmed quotes accepted.
- No duplicate market/selection or duplicate coupon legs introduced.
- Existing saved coupons, predictions, bankroll, and settlements are not rewritten.
- GLOBAL untouched.

## Expected effect
EUROPA no longer waits for every optional browser history lookup to complete before attempting to save valid coupons from fixtures whose already-persisted history satisfies all eligibility requirements. Incomplete history batches are resumed safely using cached team data.

This is an operational and eligibility-flow improvement. It does not claim a measured hit-rate or ROI increase.
