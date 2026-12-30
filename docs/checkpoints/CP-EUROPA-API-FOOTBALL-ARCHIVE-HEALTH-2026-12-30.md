# CP — EUROPA API-Football archive visibility — 2026-12-30

## Goal
Expose the progress of the persistent API-Football season archive through the existing public, read-only D1 health endpoint. This closes an observability gap: health already exposed OpenFootball and the 68-league CC BY results archive, but did not expose the shared API-Football season queue.

## Change on branch
- Add `readD1EuropeanApiFootballArchiveHealth`, which returns aggregate season and fixture/result counters filtered through the same geographic-Europe predicate used by Moneyball.
- Report total, complete, queued, running, failed, unsupported and current league-seasons.
- Report imported fixture and completed-result counts, most recent import time, and up to ten bounded failure summaries containing only season/country/competition/error code.
- Report the active importer policy: five provider requests per 15-minute run, 500 ms minimum spacing, maximum 480 scheduled calls/day. The request budget is explicitly marked shared with the approved GLOBAL archive path.
- Health response never includes owner IDs, fixture IDs, API keys, raw provider payloads or unbounded error text.
- Add unit coverage for Europe-only filtering, aggregate counters, error-summary redaction and missing D1 binding.
- Export the existing 500 ms pacing constant so the diagnostic cannot silently drift from the importer implementation.

## Unchanged production behavior
- This is diagnostic-only; it does not trigger API-Football requests or alter the archive queue/cursor.
- It does not import, update or delete any D1 history rows.
- The history start date remains 2025-01-01 for API-Football/OpenFootball archive history. The separate CC BY public-results archive retains its 2024-01-01 start.
- The 10 distinct prior-match requirement for each team remains unchanged; model coverage remains >=55%; probability remains >65%; EV remains >=+3%; fresh exact-match pre-match odds and €5 virtual stake rules are untouched.
- No coupons, coupon legs, odds snapshots, predictions, results, bankroll transactions or settlements are modified.

## Verification boundary
- Feature branch: `feat/europa-api-history-health-20261230`, based on main `ae8893652cff4d5ba5ea739e340c3df195d7b76f`.
- Focused Vitest coverage is added but has not yet been executed on this branch.
- Full Moneyball CI, TypeScript, build, Wrangler validation and Cloudflare deploy are still required.
- Do not claim the API-Football backlog has advanced until the post-deploy health response shows it. Do not claim universal 10/10 readiness until an authenticated EUROPA scan reports the actual per-fixture home/away history counts.

## Existing production baseline (read-only health at 2026-12-30)
- All four D1 databases: ready, 36/36 migrations, no missing tables.
- OpenFootball: 147/147 league-season rows complete; 30,410 imported fixture/result rows.
- CC BY 4.0 public European dataset: 68/68 allow-listed competitions complete; 36,087 results; 28 countries.
- These independent source counters overlap and must not be added as unique fixtures without canonical de-duplication.
