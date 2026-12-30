# CP — EUROPA history readiness, recovery and archive priority

Date: 2026-12-30 (Europe/Brussels)

## User-device evidence reviewed
The user supplied authenticated Android screenshots from the production Moneyball Worker.

### EUROPA scan/history status
- API-Football browser history batch: 42 unique target teams, 42 cache hits, 0 new team requests, 0 new API requests, 0 pending teams, `history_complete=true`.
- D1 persistence reported 2,353 verified results saved.
- The API-Football account diagnostic showed plan Pro and 7,381/7,500 daily requests already used (119 remaining); the per-minute remaining header was unavailable.
- The history batch's `complete=true` means request/continuation transport completed. It does **not** mean every team's usable sample reached ten matches.
- Coupon diagnostics separately reported 52 prediction rows blocked by the 10/10 history gate; 23 candidates reached coupon price/EV checks and zero qualified in that scan. Missing fresh quote and EV / MAIN minimum-odds checks were additional, distinct rejection causes.
- Do not infer that the 42 cached team samples are all >=10. A cached terminal short sample can be a completed API lookup while still failing the coupon history gate.

### Shared European archive status (visible in user screenshots)
- Archive catalogue: 1,419 league-seasons.
- Complete: 149; queued: 1,270; no API coverage: 548; errors to inspect: 6.
- Available archived match results shown: API-Football 3,308 and OpenFootball 29,861, total 33,169.
- xG coverage and historical standings coverage were still empty in this snapshot. Neither xG nor standings should be fabricated or used to bypass verified-result history.

## Root-cause distinction
There are two separate notions of completion:
1. Browser team-history transport completion (`history_complete`) — all requested teams were cached or their permitted provider/season lookups were exhausted.
2. Coupon readiness — each target team must still have ten distinct verified, in-scope results before kickoff.

The user-visible diagnostics now report per-team short/full samples separately. A terminal short sample is not presented as a fully ready sample.

The shared archive backlog was also substantial. The archive importer previously selected queued API-Football league-seasons by oldest `last_synced_at`, then ascending season and league ID. This could spend the capped daily archive budget on older seasons while current-season records remained queued.

## Prepared code change (not merged/deployed)
Branch: `fix/europa-prioritize-current-archive-20261230`

Branch comparison:
- Base: `main`
- Ahead: 22 commits
- Behind: 0
- Changed source/test/checkpoint files: 8

### Implementation changes
1. Archive importer prioritizes `is_current DESC`, then `season DESC`, then oldest sync timestamp and league ID. The same priority is applied to standings work.
2. EUROPA history diagnostics distinguish transport completion from 10/10 readiness and report short samples for up to 50 teams.
3. When a target fixture has no season metadata, browser history now consults API-Football `/teams/seasons?team={id}` after the latest-99 lookup, and continues through eligible prior seasons.
4. Deferred `needsSeasonDiscovery` state is persisted, so a quota-interrupted scan can resume the season lookup rather than marking a short sample terminal or getting stuck.
5. The team-season list has its own 24-hour browser cache so the provider's recommended per-team season lookup is not repeated on every scan.
6. Cached history counts distinct provider fixture IDs, not raw array length, preventing duplicate rows from falsely satisfying 10/10.
7. Short history and short/pending cache states are surfaced separately in the Matches scan toast, including examples of blocked fixtures.

### Quality and data boundaries preserved
- Europe-only senior men's competition eligibility remains unchanged.
- Coupon history threshold remains ten distinct verified prior matches per team.
- Model coverage remains at least 55%; calibrated P, fresh exact-market odds, EV and existing coupon odds-floor checks are unchanged.
- EUROPA history date cutoff remains 2025-01-01 for API owner history. The existing public archive history reader retains its independent documented cutoff.
- The archive API budget remains one request per 15-minute cron run (96/day).
- No synthetic scores, xG, lineups, injury data or odds are created.
- No existing coupons, coupon legs, frozen odds, predictions, results, bankroll transactions or settlements were rewritten.

### Official provider endpoint evidence
The current API-Football documentation confirms that `/teams/seasons` accepts a team ID and returns the available season years as a list, with one call per day recommended. It also confirms season values are 4-digit starting-year identifiers. See https://www.api-football.com/documentation-v3.

## Tests added, not yet executed
- Unit test for selecting supported fallback seasons and rejecting values below the permitted 2024 season label.
- Cache test for short terminal team samples: transport may be complete while history readiness is false; duplicate fixture rows must not count twice.
- Integration-style mock test for a fixture whose season field is absent: the flow should request the team seasons list, resume with 2025 season fixtures, and count distinct verified history rows.
- Unit test for the 24-hour team-season cache.
- Import-priority assertions for current/newest fixtures and standings archive work.

## Validation and deployment boundary
- Source and test files were fetched again from the prepared GitHub branch; expected code paths and files were verified.
- Attempted to clone the branch into the available container for local tests, but outbound DNS to github.com was unavailable. No local test run could be completed.
- The user's earlier GitHub Actions quota constraint was respected; no Actions workflow was triggered.
- Typecheck, full test suite and Cloudflare Worker build have **not** been run for this branch.
- No PR was opened, no merge occurred and no production deployment occurred.
- Do not claim production archive prioritization or history recovery is active until tests pass and a production Worker deployment is verified.

## Safe next steps
1. Run focused `api-football-browser` and archive importer tests, full Moneyball tests, typecheck and Cloudflare Worker build on an available non-GitHub-Actions cloud runner.
2. Review and merge only after successful validation.
3. Deploy the production Worker, then verify the next archive batch selects a current/newest season.
4. On the user's Android browser, run one fresh authenticated EUROPA history scan; inspect the new full/short/pending team diagnostics and D1 coupon history gate.
5. Inspect and retry the six failed archive imports using the existing **Ponów błędne importy** control; do not reset browser storage or remove the API-Football key.

## Data safety
This branch changed source files only. No production D1 data was changed. Existing coupons, odds locks, predictions, results, bankroll and settlements were untouched.
