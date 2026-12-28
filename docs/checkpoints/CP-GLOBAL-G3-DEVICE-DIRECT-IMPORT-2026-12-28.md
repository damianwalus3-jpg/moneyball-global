# CP — GLOBAL G3 device-direct API-Football history import

Date: 2026-12-28 (Europe/Brussels)

## Problem
The production Worker API-Football egress had a persisted shared-IP cooldown. The server-side G3 recent-history importer therefore deferred its pending fixture targets until the cooldown expiry, even though the signed-in Android browser may have a locally saved API-Football Pro key and a different network egress.

## Change
- Added a device-direct API-Football `/odds?fixture={id}` fetch path for the G3 recent-history importer.
- The API key is read from the existing origin-scoped browser storage and is used only in the browser's request header. It is never sent to the Moneyball Worker, included in request bodies, persisted in D1, or logged.
- The authenticated Worker returns only the next bounded owner-scoped target page (D1 match ID + API-Football fixture ID).
- The browser checks the API-Football subscription and quota before fetching, keeps a reserve of at least 100 daily requests or 10% of the daily limit, respects the per-minute reserve, and fetches at most 25 fixture boards per batch.
- The browser sends the returned provider payloads (not the API key) to a new authenticated Worker action. The Worker revalidates exact fixture ID, country, competition, kickoff, and the API-Football fixture-level `update` timestamp. Only pre-kickoff quotes within the existing 14-day evidence window are persisted.
- The importer is automatically advanced once per 15-minute slot while the signed-in user is viewing GLOBAL and a local API-Football key is saved. The existing server-side scheduled importer remains the fallback when no local key is available or after the Worker cooldown expires.
- When the recent-history import completes, the app automatically re-reads G3/G4/G6 readiness and starts the guarded virtual coupon generation flow only if the existing gates allow it.

## Preserved
- No API key leaves the browser.
- No cooldown or provider quota is bypassed on the same egress.
- No synthetic timestamps are created.
- No match is accepted on name-only matching.
- No thresholds, EV/P requirements, bookmaker validation, coupon stakes, G3/G4/G6 rules, or GLOBAL/EUROPA separation were weakened.
- No D1 migrations or schema changes.
- Existing coupons, bankroll entries, quotes and settlements are not rewritten.

## Expected effect
When the local API-Football key is saved on the Android browser, recent G3 quote import can proceed through the phone's network without waiting for the shared Cloudflare egress cooldown. If the phone's API-Football connection is also rate-limited, the importer stops, preserves progress and resumes on a later 15-minute slot. The existing server scheduler remains available as a fallback.

## Verification boundary
This checkpoint records the code change. Production use is confirmed only after the merged Cloudflare deploy and a signed-in GLOBAL page run showing `browser_transport=device_direct`, provider requests made, and accepted quotes saved. The G3 gate is not claimed PASS until the live readiness report says PASS.
