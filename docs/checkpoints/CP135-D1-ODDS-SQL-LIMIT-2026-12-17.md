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

## Exact Cloudflare failure identified and fixed (2026-12-17 09:44 UTC)
User supplied the complete Cloudflare build log. The Vite/Nitro production build itself completed successfully. The failure occurred only in the Workers Builds **Preview command**:
`npx wrangler preview` → `Your Wrangler configuration is missing a previews block`.

This was not a TypeScript, Vite, Nitro, or SQL-import build failure. Cloudflare's official Preview configuration docs confirm the `previews` block is required and may be empty. An empty block is intentionally used for now because no separate Preview D1 databases have been provisioned; do not bind branch previews to production D1 databases. The preview may therefore lack runtime D1 functionality, but this safely allows preview deployment without exposing production data. Production D1 bindings remain unchanged at top level.

Fix committed to `wrangler.jsonc`:
```json
"previews": {}
```
Commit: `594f20ee3b703a7cb517bfb77c667cb08f38bbc5`.

Official docs:
- Preview configuration: https://developers.cloudflare.com/workers/previews/configuration/
- Preview flow: https://developers.cloudflare.com/workers/previews/
- Workers Builds: https://developers.cloudflare.com/workers/ci-cd/builds/configuration/

## Next verification after preview config fix
- Wait for CI validation and Cloudflare Preview build on commit `594f20e...`.
- If preview build succeeds, this proves PR preview deployment path is unblocked. It does NOT prove production deployment.
- Merge only after required checks are green.
- Production `main` must deploy with the production deploy command (`npx wrangler deploy`), not the Preview command. Verify Cloudflare's production deployment status and then perform one real scan.
- If the preview runtime is needed for end-to-end testing, provision four isolated preview D1 databases and add their bindings under `previews.d1_databases`; never reuse production IDs for branch previews.


## Production repair merged and deployed (2026-12-17 09:56 UTC)
- PR #134 merged successfully using squash.
- Merge commit on `main`: `6d32a9cd07fdb04399616ffda0e4b6d2256063c7`.
- GitHub CI run `50025716101`: SUCCESS.
- Production Cloudflare deploy run `50025716195`: SUCCESS.
  - Geographic Europe scope helper: PASS.
  - Supabase Edge Functions type-check: PASS.
  - Tests: PASS.
  - API-Football egress relay syntax: PASS.
  - Type-check: PASS.
  - Cloudflare Worker build: PASS.
  - Deploy to Cloudflare Workers: PASS.
  - Verify all four production D1 databases and seven migrations: PASS.
- D1 diagnostics run `50025716149`: SUCCESS.
- Production branch `main` is now at `6d32a9cd07fdb04399616ffda0e4b6d2256063c7`.
- The Vercel status check remains failed because the free daily deployment cap was exceeded. This is a separate, unused Vercel deployment path; it does not invalidate the successful Cloudflare Worker production deployment. Do not pay/upgrade Vercel.
- The production deployment proves the code is live and D1 infrastructure checks passed. It does NOT prove a real API-Football scan has completed or that odds rows were imported. The next proof requires one user-triggered scan with the locally stored API-Football key.
- User action: open `/mecze`, confirm the local key remains saved, then press `Uruchom skan` once. If a cooldown message appears, wait for the displayed cooldown rather than repeatedly pressing. Send the resulting scan status/details (not the API key).
- On successful scan, inspect `history_sync`, fixtures count, provider odds count and accepted bookmakers, prediction count, and any remaining SQL errors. Check for duplicate coupon creation and bankroll movement; no coupon should be claimed until confirmed.


## CP136 — API-Football history quota fix deployed (2026-12-17)
- Root cause confirmed from source: `src/lib/api-football-browser.ts` computed history request budget with `account.requests_per_minute_remaining ?? 0`. When API-Football Pro omitted the per-minute response header, the unknown value was treated as zero, so history sync was silently skipped.
- PR #135: https://github.com/damianwalus3-jpg/moneyball-global/pull/135
- Fix: preserve unknown minute quota as unknown; when daily quota is known, use the daily quota with a conservative fallback ceiling of 80 requests and existing one-third history budget. Fail closed only when both quota values are unknown.
- Regression test added for a Pro account response with no per-minute quota header.
- PR validation run `50026459896`: SUCCESS.
- PR #135 merged; production main commit: `4317ef9d3bedb38dacda1faaa720ef4845e5c97b`.
- Production deployment run `50026731201`: SUCCESS at 2026-12-17T10:02:11Z.
- Cloudflare Workers Builds check: SUCCESS.
- Post-merge validation run `50026731264`: SUCCESS.
- Production deployment steps: Deploy to Cloudflare Workers SUCCESS; Verify all four production D1 databases and seven migrations SUCCESS.
- Main branch verified at `4317ef9d3bedb38dacda1faaa720ef4845e5c97b`.
- Important: deployment and regression tests confirm code and infrastructure deployment, NOT a new real scan. The latest user-provided real scan before this fix showed 4 European fixtures, 219 imported odds, 3 event-ID matches, 0 saved predictions, 12 rejected, and 0 odds-covered league catalog entries.
- Next required verification: user opens `https://moneyball-global.damianwalus3.workers.dev/mecze` on the same phone/browser where API-Football key is stored and runs one scan. Do not ask for or expose the API key. Capture the new scan's history_sync (teams_requested, fixtures_received, results_saved, complete), fixtures, odds mapping, prediction count, rejection reasons, and coupon creation status.
- If history now saves but predictions remain zero, inspect league eligibility/catalog coverage and fixture-to-odds market mapping separately; do not assume the quota fix resolves those independent blockers.
- No coupon has been confirmed created; do not claim otherwise.
- Supabase remains untouched. Production D1 databases remain intact.
