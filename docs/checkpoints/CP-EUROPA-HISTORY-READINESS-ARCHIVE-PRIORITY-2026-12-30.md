# CP — EUROPA history readiness and archive priority

Date: 2026-12-30 (Europe/Brussels)

## User-device evidence reviewed
The user supplied authenticated Android screenshots from the production Moneyball Worker.

### EUROPA scan/history status
- API-Football browser history batch: 42 unique target teams, 42 cache hits, 0 new team requests, 0 new API requests, 0 pending teams, `history_complete=true`.
- D1 persistence reported 2,353 verified results saved.
- The API-Football account diagnostic showed plan Pro and 7,381/7,500 daily requests already used (119 remaining); the per-minute remaining header was unavailable.
- The history batch's `complete=true` means the request batch/continuation finished. It does **not** mean every team's usable sample reached ten matches.
- Coupon diagnostics separately reported 52 prediction rows blocked by the 10/10 history gate; 23 candidates reached coupon price/EV checks and zero qualified in that scan. Missing fresh quote and EV / MAIN minimum-odds checks were additional, distinct rejection causes.
- Do not infer that the 42 cached team samples are all >=10. Existing short terminal samples can be cached and counted as completed for the browser-fetch operation while still failing the coupon history gate.

### Shared European archive status (visible in user screenshots)
- Archive catalogue: 1,419 league-seasons.
- Complete: 149; queued: 1,270; no API coverage: 548; errors to inspect: 6.
- Available archived match results shown: API-Football 3,308 and OpenFootball 29,861, total 33,169.
- xG coverage is still empty and standings coverage is zero in this snapshot. Neither xG nor standings should be fabricated or used to bypass verified-result history.

## Root-cause distinction
There are two separate notions of completion:
1. Browser team-history transport completion (`history_complete`) — all requested teams were cached or their permitted provider/season lookups were exhausted.
2. Coupon readiness — each target team must still have ten distinct verified, in-scope results before kickoff.

The user-visible diagnostics should not present these as equivalent. A team may have a terminal short sample and therefore no pending provider request while its forecast remains correctly blocked at 7/10, 8/10 or 9/10.

The shared archive backlog is also substantial. The archive importer previously selected queued API-Football league-seasons by oldest `last_synced_at`, then ascending season and league ID. This can spend the capped daily archive budget on older seasons while current-season records remain queued.

## Prepared code change (not merged/deployed)
Branch: `fix/europa-prioritize-current-archive-20261230`

Two commits:
- `8ad44b63e1f218cd8a1eaf8cb8b668cd0479d2a5` — `fix(archive): prioritize current European seasons`
- `7979d7f1141faae6209fa887ae14a94650a7071b` — `test(archive): protect current-season import priority`

Change:
- Prioritize `is_current DESC`, then `season DESC`, then oldest sync timestamp and league ID.
- This directs the existing capped archive requests toward active/current and newest seasons before older backlog.
- The archive request ceiling, Cron cadence, API key handling, Europe-only eligibility, date cutoffs, verified-history rules and coupon gates remain unchanged.
- Added a test protecting the import-priority policy.

GitHub compare confirmed branch is 2 commits ahead of main, 0 behind, with exactly two changed files:
- `server/utils/d1-european-season-archive.ts`
- `server/utils/d1-european-season-archive.test.ts`

## Validation and deployment boundary
- Source and test files were fetched again from the prepared branch and the intended SQL order/test reference were verified.
- Automated test suite, typecheck and Worker build have **not** been run for this branch.
- No PR was opened, no GitHub Actions workflow was triggered, no production deployment occurred.
- Do not claim production archive prioritization is active until tests pass and a production Worker deployment is verified.

## Safe next steps
1. Run the focused archive importer test, full Moneyball tests, typecheck and Cloudflare Worker build on a non-GitHub-Actions cloud runner.
2. Review and merge only after successful validation.
3. Deploy the production Worker, then verify the next archive batch selects a current/newest season.
4. Add a separate readiness diagnostic that reports, per team, distinct usable history count (0–10+), cache state (full/short), and whether more permitted seasons/data remain. Keep `history_complete` as a transport-completion field, not a coupon-readiness signal.
5. Inspect and retry the six failed archive imports using the existing **Ponów błędne importy** control; do not reset local browser storage or remove the API-Football key.

## Data safety
No production D1 data was changed by this branch. Existing coupons, odds locks, predictions, results, bankroll and settlements were untouched.
