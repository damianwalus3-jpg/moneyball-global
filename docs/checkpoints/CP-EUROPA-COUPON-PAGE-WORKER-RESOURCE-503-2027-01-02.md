# CP — EUROPA coupon-page Worker resource exhaustion — 2027-01-02

## User evidence
- Android reported HTTP 503 for `GET /api/d1/coupon-page-data`.
- Cloudflare detail: Worker exceeded CPU time or memory and was terminated.
- A related EUROPA scan attempt also showed transport failures for `/api/d1/scan/run` and `/api/d1/matches`; these must not be assumed fixed solely by the coupon-page change.
- The reported coupon-page response contained no usable generator data, so no coupon write or financial action was confirmed.

## Root cause class and code path
- The authenticated coupon-page handler loaded every owner coupon and every owner coupon leg on each page request.
- It then expanded linked prediction IDs, queried three prediction stores, and loaded related match/result rows.
- The page only displays a recent clean history, but the server performed unbounded coupon and leg reads. This is an avoidable Worker memory/CPU exposure.
- This identifies an unbounded hot path; the screenshot alone does not prove which individual SQL statement exhausted the Worker.

## Changes in this branch
1. Bound the initial coupon-page read to the latest 500 coupons plus one overflow row to detect truncation.
2. Fetch coupon legs only for those selected coupon IDs, in owner-scoped chunks, rather than loading every leg belonging to the owner.
3. Continue to load linked prediction snapshots, matches, results and ledger aggregates only for the selected coupon set.
4. Expose `history_truncated` in the page data and show a Polish notice when more than 500 coupons exist. Older records remain in D1 and are not deleted.
5. Add regression tests for bounded limit metadata and owner-scoped/chunked coupon-leg queries.

## Invariants
- No coupon rows, legs, prediction rows, results, odds, bankroll transactions or user history are deleted or rewritten.
- No changes to scan scope, API-Football quotas, model probabilities, 10-match/team history, 55% coverage, odds freshness, EV +3%, minimum odds, coupon composition, stake or settlement.
- No production scan, provider request or financial write was executed during this repair.
- This patch addresses the unbounded coupon-page read path only. The scan endpoint and matches endpoint transport failures still require their own stage evidence if they persist.

## Verification required
- CI: tests, Deno, TypeScript, app build, Cron validation and Wrangler dry-run.
- Production deploy after approved merge.
- Authenticated Android acceptance: open Coupons and EUROPA Matches, run one manual EUROPA scan, and verify response/stage telemetry, imported history, predictions and any saved coupon IDs/legs. A green build/deploy is not proof of end-to-end scan completion.
