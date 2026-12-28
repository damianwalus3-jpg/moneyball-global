# CP-EUROPA-TOMORROW-D1-503-2026-12-28

## User-visible incident
- User provided an Android screenshot from Moneyball → Mecze → EUROPA → Jutro.
- Visible message: `Operacja MONEYBALL D1 nie powiodła się (503).`
- Screenshot did not include the failed endpoint or a diagnostic stage; do not claim a unique runtime SQL statement was conclusively identified from that screenshot.

## Static finding and remediation
- Scan endpoint `server/routes/api/d1/scan/run.post.ts` had a redundant third UNION branch for EUROPA:
  `SELECT ... FROM matches WHERE owner_id=? AND source='API-Football'`.
- This branch loaded the user's entire stored API-Football match history for every EUROPA scan. The subsequent `mapPersistedDailyEuropeanFixture` discarded every row outside the requested Europe/Brussels date. The owner/date and owner/kickoff-day branches already covered the eligible date window.
- New helper `server/utils/d1-scan-fixture-query.ts` builds an indexed, date-scoped EUROPA query using only owner + kickoff_date and owner + substr(kickoff_at,1,10) branches. GLOBAL retains its separate bounded multi-day branch and is unchanged.
- Added regression tests asserting EUROPA binds only the selected date and never builds the unbounded API-Football source branch; GLOBAL continues to use three bounded branches.
- Scan session lookup and latest-run preflight are read-only and now retry up to two times with bounded backoff only on classified D1 overload errors. No writes are automatically replayed.
- The initial `scan_runs` INSERT now occurs inside the scan error boundary; startup failures are returned as structured diagnostics instead of an unclassified Worker failure.
- D1 preflight failures return a safe stage/code (`session_lookup` or `latest_scan_query`) and log redacted diagnostic detail. Generic client-side D1 503s now include the endpoint path.

## Release
- PR #729: https://github.com/damianwalus3-jpg/moneyball-global/pull/729 — merged.
- Merge commit: `6b336e7b6c27bbce49e0def5557b1cc348cf6d6d`.
- Branch CI #4292: SUCCESS.
- Post-merge CI #4293: SUCCESS — 1,579 tests across 132 files; TypeScript, build, Cron handler validation and Wrangler dry-run all passed.
- Cloudflare deploy #1966: SUCCESS.
- Production Worker version: `fd795a19-0938-4fb8-8c0f-7da868ec17b4`.
- Production health after deploy: `ok=true`, `auth_crypto_ready=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds each `31/31` migrations with no missing tables.

## Preserved behavior
- No API-Football key, request budget, provider quota, model, probability, history, quote freshness, EV, coupon threshold or bookmaker policy was changed.
- No coupon, bankroll, stake, payout or settlement record was rewritten.
- No API-Football scan response is fabricated or forced. If provider limits or missing data remain, the app must report them.
- No automatic retry of any coupon or bankroll write was introduced.

## Remaining Android acceptance
- The user should reload Moneyball normally (do not clear app data or delete the locally saved API-Football key).
- Open Mecze → EUROPA → Jutro and press `Analizuj mecze na jutro` once.
- Confirm the scan finishes and reports matches/odds pages. If another error appears, the updated message should identify an endpoint and/or diagnostic stage/code; share that new screenshot.
- Do not claim the original 503 is conclusively resolved until one authenticated Android tomorrow scan completes successfully. Public `/api/d1/health` confirms database readiness, not user-session scan execution.
