# CP — OpenFootball public failed-season diagnostics
Date: 2026-12-30 (Europe/Brussels)

## Current production evidence
- Canonical production health endpoint reports the shared OpenFootball archive at 147 league-seasons: 141 complete, 0 running, 6 failed.
- The separate CC BY 4.0 EUROPA archive is complete: 68/68 leagues, 36,087 results, 28 countries, history from 2024-01-01.
- All four production D1 databases report ready at 36/36 required migrations with no missing tables.
- The authenticated `/api/d1/european-archive/status` endpoint returns 401 without a Moneyball user session. TinyFish interactive browser automation is currently unavailable because its wallet balance is $0.00. No production writes or retries were issued.

## Diagnosis
The public `/api/d1/health` endpoint previously exposed only the aggregate OpenFootball failed count. That was insufficient to identify the failing public source files safely from an unauthenticated health read. The full error details remain behind the signed-in endpoint.

## Change on this branch
- Add a small read-only query for up to 10 failed `archive_source='OpenFootball'` rows.
- Public output includes only season, country, competition name and the bounded provider error code.
- It does not expose raw error details, fixture IDs, user IDs, owner IDs, coupon IDs or financial data.
- No changes to queue/cursor state, archive rows, importer behavior, results, odds, predictions, coupons, settlements or bankroll.
- No API-Football calls and no provider quota consumed.

## Validation boundary
- Branch: `fix/openfootball-public-failure-diagnostics-20261230`
- Base: `main` at `ca3d3063074b09fd84f8e06b3368c42d027c9185`
- Diagnostic code is committed; CI, TypeScript, Worker build, production deployment and the post-deploy health read are still pending.
- This is diagnostic plumbing only. It does not claim that any of the six failed imports have been repaired.

## Next steps
1. Validate the PR with the repository's Moneyball CI and Cloudflare Worker build.
2. Merge only after validation passes, then read the sanitized failed-season list from the production health endpoint.
3. Identify each exact cause (missing source file, parser/empty-data issue, transient HTTP failure or D1 write failure) and make the narrowest fix.
4. Retry only the failed source rows through the existing cursor/backoff mechanism; preserve already imported results.
5. Confirm the OpenFootball result count and failed count after the repair. Keep the 68/68 EUROPA CC BY archive as a separate success metric.
