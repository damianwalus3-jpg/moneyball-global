# CP135 — D1 odds SQL parameter limit (2026-12-17)

## Repository state
- Repository: `damianwalus3-jpg/moneyball-global`
- Production branch at start: `main`
- Last confirmed production main commit before this repair: `6c5dbb561395b3322ad11379f39096dbe67ab926`
- Repair PR: [#134](https://github.com/damianwalus3-jpg/moneyball-global/pull/134)
- Repair branch: `fix/d1-odds-sql-variable-limit-20261217`
- Latest repair commit: `0043ed7acd77728ba929c62ee4e46d0b8a2299b4`

## User-visible production error
Latest failed scan shown by user:
`D1_ERROR: too many SQL variables at offset 525: SQLITE_ERROR`

The scan card showed status `failed` at 2026-12-17 10:37 Brussels. The page also displayed a local API-Football key field. User subsequently confirmed the key is saved locally in the browser; never request the key in chat.

## Root cause and repair
- Provider odds multi-row INSERT used batches of 40 rows, with 23 bound columns per row (up to 920 SQL variables).
- Initial PR commit incorrectly reduced batches to 10 rows (230 variables), still above the conservative D1 limit.
- Corrected both odds import paths in `server/routes/api/d1/scan/run.post.ts` to batches of 4 rows (4 × 23 = 92 bound parameters), below the 100-parameter D1 limit.
- Latest commit: `0043ed7acd77728ba929c62ee4e46d0b8a2299b4`.
- Do not claim production fix until Cloudflare deployment succeeds and a real scan proves odds import works.

## Verification
- GitHub validation workflow run `50023683602`: SUCCESS (tests, type-check, build, Wrangler dry run all completed).
- Cloudflare Workers build for commit `0043ed7...`: FAILED; no deployment created.
- Cloudflare build detail URL: `https://dash.cloudflare.com/5d274d1150c777509deda34bef183448/workers/services/view/moneyball-global/production/builds/62514b69-f2ca-47e5-9ccc-0c7156c693b3`.
- Build logs are behind Cloudflare login; current tool session cannot read them. Need inspect this build's **Logs** in Cloudflare Dashboard and capture the first actual error line. Do not guess the cause.
- Vercel deployment failure is separate: free daily deployment cap exceeded (`api-deployments-free-per-day`, >100); do not upgrade/pay. Production app is Cloudflare Worker.

## Current PR state
- PR #134 remains OPEN and unmerged.
- Cloudflare build failure means repair is not yet deployed.
- PR description must describe batch size 4 / 92 params (not the superseded batch size 10).
- Production main remains `6c5dbb561395b3322ad11379f39096dbe67ab926` until a verified merge/deploy.

## Required next steps
1. Open Cloudflare build URL above while logged into Cloudflare.
2. Read first failure in build logs. Fix the actual Cloudflare-specific error; do not make blind changes.
3. Re-run checks; confirm GitHub validation and Cloudflare Worker build are green.
4. Merge PR #134 only after the required checks pass.
5. Verify deployment of `moneyball-global` Worker.
6. Ask user to reload `/mecze` and run exactly one controlled scan. User's API-Football key is stored locally; don't ask them to paste it into chat.
7. Verify scan response: `history_sync`, fixtures imported, provider odds rows/bookmakers, predictions, approved/rejected decisions, and error state.
8. Confirm no duplicate coupon or unintended bankroll movement. User wants coupons at €5 stake; do not create or claim a coupon without scan evidence.

## Application / user requirements
- All European men's senior domestic league fixtures for each day.
- Use API-Football Pro key already stored locally by the user.
- Accept odds from any bookmaker returned by API-Football, not Bwin-only.
- Freeze first confirmed odds and never silently replace them later.
- Predictions should be gated; explain accepted/rejected outcomes.
- Coupon stake €5 and show estimated payout.
- Preserve existing data; do not delete Supabase or bulk-migrate old data.
- User works from Android only; all steps must be mobile/cloud friendly.
- Do not claim a scan or coupon succeeded without real production evidence.

## Account / D1 status from prior checkpoint
- First-owner bootstrap PR #133 was merged and deployed.
- User opened the application successfully and reached the dashboard.
- The dashboard showed Cloudflare D1 active; that alone does not prove a scan succeeds.
- Do not expose or request `MONEYBALL_OWNER_SETUP_CODE`; user configured it in Cloudflare. Do not ask for its value.

## Handoff instruction
Continue from PR #134 and this checkpoint. First retrieve the Cloudflare build logs for the failed build and resolve the exact failure. No restart/rebuild of the app is needed at this point.
