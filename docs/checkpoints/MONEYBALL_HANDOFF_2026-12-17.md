# MONEYBALL GLOBAL — checkpoint 2026-12-17

## Repo and working rules
- Repository: https://github.com/damianwalus3-jpg/moneyball-global
- Production branch: `main`
- Latest merged commit: `d35f2fbb12848bc1cdb184958e2d73643629c0d3` (PR #163 squash merge).
- User works from Android only. Do not propose desktop/self-hosted runner steps.
- Do not use TinyFish.
- API-Football Pro key is stored in the user's browser localStorage. Never request it, copy it into repo, or claim a repo-side scan can access that local key.
- Canonical production target is Cloudflare Workers + four D1 databases. Vercel is not the canonical deployment.
- No real-money bets. Coupons are virtual.

## Coupon rules — preserve exactly
- Probability must be strictly greater than 65% (65% itself is rejected).
- Minimum EV: +3%.
- Fresh, verified pre-match odds from any bookmaker returned by API-Football; first confirmed quote is immutable/locked.
- MAIN: one selection.
- MEGA: exactly three selections.
- JACKPOT: 1–20 selections, combined AKO odds target 2.80–3.00.
- Virtual stake: €5 per coupon.
- No duplicate match across saved coupons for the same day and no reuse of matches in active coupons.
- Never lower thresholds or create weak/fake-odds coupons.
- User wants all qualifying European matches for each day.

## Changes already merged
- PR #157: automatic MAIN/MEGA/JACKPOT generation after successful scan; CI #1987 SUCCESS.
- PR #158: retry incomplete coupon types, deterministic request IDs, reserve used fixtures after settlement. Merged; original checkpoint noted no fresh CI at that time.
- PR #160: scan/report readability; CI #1997 SUCCESS.
- PR #161: dashboard count uses shared eligibility/dedup filter; CI #1999 SUCCESS; Cloudflare deployment #1313 SUCCESS.
- PR #162: per-fixture scan coverage counters; CI #2001 SUCCESS; merged as commit `6edcf983f92768e406d4c07cf1b2b53c78eda8a2`.
- PR #163: exposes exact fixtures missing verified history or fresh bookmaker odds, with up to 10 samples in the UI and API. Merged as commit `d35f2fbb12848bc1cdb184958e2d73643629c0d3`.

## PR #163 validation and merge
- PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/163
- Head commit: `0e6d1c6ee427bdc3a0022c0b258f2d5eb9763eae`
- Latest PR CI run #50066736319: SUCCESS. Tests, TypeScript, Build, Wrangler dry-run all passed.
- A TypeScript issue (competition name may be null) was fixed with fallback text; fix commit `0e6d1c6ee427bdc3a0022c0b258f2d5eb9763eae`.
- PR #163 squash-merged to main: merge commit `d35f2fbb12848bc1cdb184958e2d73643629c0d3`.

## Production deployment status at checkpoint time
- Cloudflare deploy workflow run #50066970435 for merge commit `d35f2fbb12848bc1cdb184958e2d73643629c0d3`.
- Final verified status: SUCCESS (completed 2026-12-17).
- Successful completed deploy steps: setup, checkout, Bun, dependencies, additive migrations to all four production D1 databases, Deno, Europe-scope test, Supabase Edge Functions type-check, tests, egress relay syntax validation, main TypeScript type-check, Cloudflare build.
- Current step at last poll: `Deploy to Cloudflare Workers` IN_PROGRESS.
- Pending after deploy: verify all four production D1 databases and eight migrations.
- Main-branch CI run #50066970521: SUCCESS, including tests, type-check, build, Wrangler dry-run.
- Deployment run URL: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50066970435
- Main CI URL: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50066970521
- Production deployment and verification are confirmed complete: run #50066970435 SUCCESS; all four D1 databases and eight migrations verified SUCCESS.

## Current code behavior / important limitations
- Auto coupon generation exists in `src/routes/_authenticated/mecze.tsx` and is called after successful `runD1DailyScan`.
- It filters by active prediction version, `isCouponCandidate`, today's kickoff in Europe/Brussels, fresh confirmed odds, EV >=3%, and no active/used fixture.
- It attempts MAIN (1), MEGA (exactly 3), JACKPOT (target odds range) with €5 virtual stake and deterministic daily request IDs.
- The daily scan is triggered when the authenticated user opens `/mecze` with API key available in browser localStorage. It is NOT a background scan when the app is closed.
- Do not claim coupons are written in production until a real authenticated scan and D1 write are verified.
- Per-fixture diagnostics now include counts: analyzed, with model picks, without verified history, with fresh quotes, without fresh quotes; and sample fixtures for missing history/quotes.
- Known potential scan limitation still requiring investigation: `src/lib/api-football-browser.ts` has `MAX_SEASON_CATALOGS_PER_SCAN = 4`; if more than four distinct seasons are returned for a date, it may throw `TOO_MANY_FIXTURE_SEASONS` and return an empty scan. Not yet proven to be the cause on current data. Investigate without blindly increasing API quota.
- `MAX_FIXTURES = 5000`; `MAX_TEAM_HISTORY_REQUESTS_PER_SCAN = 200`; odds pagination uses up to 100 pages and cursor is persisted in localStorage.

## Exact next actions for the next chat
1. Poll Cloudflare deployment run #50066970435 until terminal state.
2. Confirm `Deploy to Cloudflare Workers` SUCCESS and `Verify all four production D1 databases and eight migrations` SUCCESS. If failed, inspect logs and fix the specific cause.
3. Check current main SHA and ensure it is still `d35f2fbb12848bc1cdb184958e2d73643629c0d3` or later.
4. Ask user to open the deployed app on Android, go to `/mecze`, and run the daily scan (API key remains local). User can share the scan report/screenshot.
5. Read the new fixture coverage counters and sample rows to determine why fixtures are not getting predictions: missing verified history vs missing fresh odds vs no model picks.
6. Verify coupon creation in the app and D1 after scan. Report MAIN/MEGA/JACKPOT separately; do not claim success based only on code presence.
7. Audit European fixture completeness and investigate the 4-season catalog hard-fail path. Preserve all coupon thresholds and odds-lock behavior.
8. Keep progress claims evidence-based; no invented completion percentage.

## Prior confirmed production deployment
- Cloudflare deployment run #50066970435 is the current one and was still in progress at checkpoint.
- Earlier Cloudflare deployment #50064850365 for commit `6edcf983f92768e406d4c07cf1b2b53c78eda8a2` completed SUCCESS.
