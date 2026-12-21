# Checkpoint: Stage 3 — reporting and coupon settlements

Date: 2026-12-21 (Europe/Brussels)

## Scope and baseline

- Repository: `damianwalus3-jpg/moneyball-global`
- Working branch: `fix/match-analysis-integrity-audit-20261221`
- PR: #395 — **Harden full match analysis integrity and quote reuse**
- Latest verified application-code head: `9c0b3c798d3289a1eb34271080eca7e4a9cb3a41`.
- Latest test-only commit: `c3f2b33df7a97fd5923f9eecb39654d724c4d8f2`.
- Application source is verified at code head `9c0b3c798d3289a1eb34271080eca7e4a9cb3a41`; the latest test-only source commit is `c3f2b33df7a97fd5923f9eecb39654d724c4d8f2`. Commits after the test-only head are documentation-only checkpoint updates; use the current PR #395 branch HEAD for the latest checkpoint text.
- PR #395 remains **open / Draft** (59 changed files at this head; broader PR includes Stage 1/2 scanner work as well as Stage 3). This checkpoint does not claim a merge or production deployment.
- Reference policy: `docs/checkpoints/CP-COUPON-TYPE-FINANCIAL-STATS-2026-12-20.md` and `docs/D1_SETTLEMENT_RETRY_SAFETY_CHECKPOINT_2026-12-17.md`.

## Completed in code

### 1. Financial source of truth: signed bankroll ledger

- Coupon history, full Statistics, period/type finance summaries and the active coupon-page payload now receive owner-scoped aggregates from `bankroll_transactions` for both `stake` and `return`.
- Counts and amounts are retained separately. Aggregation preserves signed transaction amounts; negative return/stake entries are not made positive with `ABS(amount)`.
- The same `getCouponLedgerFinancials` validator is used by coupon cards, coupon analytics, the full Statistics finance headline and finance period reports.
- `potential_return` is forecast-only. It is never substituted for an actual payout or refund.
- A positive-stake coupon requires exactly one stake transaction whose amount matches the coupon stake (tolerance EUR 0.01). A zero-stake record requires zero stake transactions and zero recorded stake.
- A positive-stake won coupon requires exactly one non-negative return greater than stake. Health diagnostics additionally compare the booked amount with `potential_return` (tolerance EUR 0.01), but the displayed/totalled payout itself always comes from the actual return transaction, never from that forecast field. A lost coupon requires no return. A positive-stake void/cancelled coupon requires exactly one return equal to stake (tolerance EUR 0.01). A zero-stake void/cancelled coupon may have no stake or return transaction.
- Missing, negative, duplicated or mismatched ledger entries make the financial result incomplete: payout, net profit and ROI are withheld rather than estimated.
- PAPER coupons remain excluded from official financial totals.
- The active `/api/d1/coupon-page-data` path now joins an owner-filtered, signed stake/return aggregate into each coupon card. Cards can therefore verify actual payout/refund and stake using the same ledger as Statistics and the finance endpoint.

### 2. Immutable coupon decision history

- Coupon-leg market, selection, probability and odds are read only from the persisted `coupon_legs` decision snapshot or the immutable quote snapshot written with that coupon. Current mutable prediction odds/probabilities/selections are never used to backfill missing historical decision values.
- The active D1 coupon-page builder keeps the coupon visible when the historical prediction record is missing but the saved match link is available. Missing decision evidence remains visibly incomplete; it is not replaced with the latest model values.
- Settled coupon cards in both `/kupony` and the main `/panel` display ledger payout/refund and ledger net profit. Open coupons display a clearly labelled potential return.
- The main `/panel` applies the same clean-history whitelist as `/kupony` and Statistics; archived `EXTRA` coupons cannot silently appear in MEGA.
- Settled PAPER coupons are labelled as outside the official financial balance and do not produce false missing-ledger warnings.
- Missing ledger evidence on official coupons produces a visible incomplete-finance warning.
- JACKPOT requires at least three stored legs (maximum 20 in finance calculation). Partial two-leg JACKPOT records do not receive a calculated AKO or combined probability, even when coupon-level AKO/potential-return columns contain values.
- Coupon history cards show normalized legacy `canceled` and `cancelled` labels consistently.

### 3. Statistics, ROI and settlement history

- Coupon analytics deduplicate coupon IDs before computing totals.
- Conflicting duplicate financial snapshots for the same coupon ID make money/ROI incomplete rather than trusting whichever row happens to appear first.
- Conflicting status/type snapshots do not produce an arbitrary hit-rate result. Conflicting settlement dates are excluded from monthly trend grouping, while all-time status and financial figures remain available when those facts agree.
- Win rate remains wins / (wins + losses); pending, void and cancelled statuses do not enter hit rate.
- Monthly win/loss trend uses `settled_at` and the Europe/Brussels calendar. A missing settlement timestamp is not replaced with coupon creation date.
- Status normalization consistently supports both `cancelled` and legacy `canceled` values.
- The Statistics headline uses the full official ledger. Per-type MAIN, MEGA, JACKPOT, TADZIA and TEST cards use the documented clean history from 17 December 2026. Historical `EXTRA` is excluded by the existing clean-history policy; it is not silently folded into MEGA.
- The Tracker finance-type report now separates cancelled coupons from void/refund counts. It does not merge them into the same status label.
- Both D1 manual-reconciliation and cancellation endpoints use a shared guard for legacy `canceled` and `cancelled` values: an already cancelled coupon cannot be reopened by a manual reconcile, while cancellation replay remains idempotent.
- Retry upserts preserve the first return transaction's `occurred_at`; a retry can correct amount/note without rewriting the original ledger timestamp.
- Manual refresh, result synchronization and coupon mutations invalidate/refetch coupon history, bankroll, finance-summary, Tracker and statistics queries so the app does not keep stale figures in cache.

### 4. Duplicate and retry safety

- D1 migration `0007_transactional_coupon_writes.sql` defines partial unique indexes for one stake and one return per coupon, one match per coupon, and an owner/request receipt key for coupon batch creation.
- Coupon batch creation writes coupons, legs, stake rows and the owner/request receipt in one D1 batch. Replays return the original receipt IDs; the unique receipt key prevents a repeated request from creating a second batch.
- Settlement uses idempotent stake insertion and a return upsert protected by the unique return index. On conflict, the repair updates the return amount/note but **preserves the original `occurred_at` timestamp**.
- Cancellation replay uses the same repair statements and recalculates the owner's running balances.
- Result synchronization reconciles coupon state and related ledger writes in a D1 batch. A failed batch leaves the settlement retryable; the next pass cannot create a second stake/return.
- Health diagnostics check missing/duplicate returns, negative or mismatched winning payouts, cancelled refunds, stake transaction counts/amounts and running bankroll balances.
- No production coupon, prediction, result, history or bankroll row was modified during this code work. No new D1 migration was introduced by Stage 3.

## Automated verification

Latest verified application-code head: `9c0b3c798d3289a1eb34271080eca7e4a9cb3a41`.
Latest test-only commit: `c3f2b33df7a97fd5923f9eecb39654d724c4d8f2`.

GitHub Actions PR CI run: [50880462219](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50880462219) — **SUCCESS** for the latest test-only commit. The additional test covers the retry sweep's owner-scoped join, terminal-leg readiness, variable-leg JACKPOT structure and bounded batch limit.

The documentation-only current checkpoint revision also passed its full workflow: [50880805568](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50880805568) — **SUCCESS**, 83 files / 856 tests, TypeScript, production build, Cron and Wrangler dry-run all PASS.

- Test files: **83 passed**
- Tests: **856 passed**
- TypeScript, production build, Cloudflare Cron/scheduled handler and Wrangler Worker bindings dry-run: **PASS**
- The checkpoint update is documentation-only after code head `9c0b3c798d3289a1eb34271080eca7e4a9cb3a41`. The previous documentation revision at `b1ce8b08b5caa6c121a6b884e856f1781bc9c540` passed CI run [50879406682](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50879406682); this current documentation-only revision is validated separately by its own PR workflow.
- Supabase Edge Runtime dependency and Edge Function type-check: PASS
- D1 migration utilities and bounded/idempotent import validation: PASS
- TypeScript `bunx tsc --noEmit`: PASS
- Production build: PASS
- Cloudflare Cron Trigger and scheduled handler validation: PASS
- Wrangler Worker bindings dry-run: PASS
- API-Football egress relay syntax and OCI installer shell syntax: PASS

## Remaining gates — do not mark Stage 3 / project 100% before these pass

1. PR #395 remains open / Draft. Review the complete PR diff as one change set and convert it to ready only when it is approved; do not merge on unit CI alone.
2. After an approved merge, verify the exact merge SHA's Cloudflare deployment and D1 schema/health checks. This checkpoint does not claim that the current branch has been deployed.
3. In an authenticated Android session, perform an end-to-end trace for a real due fixture with independently verified final status:
   - verify the persisted `match_results` row and its two-source confirmation;
   - verify prediction and coupon-leg outcomes;
   - verify the coupon status and exactly one correct stake/return transaction (or loss/refund);
   - verify `balance_after` and the resulting bankroll balance;
   - verify the same payout, net profit, ROI and history entry in the app.
4. Inspect the deployed `automatic_results_sync` summary after a scheduled run. A run with `due_matches=0` proves only that the scheduler executed; it does not prove a real coupon settlement.
5. Recheck the live Statistics, Coupons, Tracker and Bankroll pages after deployment. No authenticated Android/UI smoke test or real production coupon settlement is claimed by this checkpoint.

## Handoff

Continue from this checkpoint and PR #395. Stage 3 implementation code is verified at `9c0b3c798d3289a1eb34271080eca7e4a9cb3a41`; latest test-only commit `c3f2b33df7a97fd5923f9eecb39654d724c4d8f2` passed 83 files / 856 tests in CI run [50880462219](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50880462219). Production deployment and authenticated end-to-end verification remain open gates. Preserve historical data and do not fabricate or backfill missing historical payouts.


## Earlier late-audit baseline — quota safety and legacy verdict reuse (854-test stage)

Verified code head: `9c0b3c798d3289a1eb34271080eca7e4a9cb3a41`.

- **OddsPapi first-use quota safety:** The monthly request budget now calculates the app ceiling using the provider's actual request limit/count, locally tracked requests and the protected 10% reserve. It checks available headroom before the first insert as well as on conflict/update; zero available headroom fails closed. Regression tests cover first-run zero budget, external provider usage and malformed counters.
- **Legacy rejected prediction reuse:** The shared pending-rejection predicate and unpriced-prediction selector now accept both explicit `ODRZUCONY` and legacy NULL/blank `verdict`, only when the row remains pending and unverified. The scan SQL update repeats the same guard, so approved, verified or settled rows are not refreshed. Tests cover NULL and blank verdict cases.
- **Legacy cancellation replay:** Manual reconciliation and cancellation replay use the common cancellation-status helper for both `cancelled` and `canceled`. A previously cancelled coupon cannot be reopened by a manual reconcile; replay remains idempotent and uses the original stored status in the guarded D1 repair statements.
- **Coupon card clarity:** The settled return label is neutral for wins, losses and refunds; a losing coupon's zero actual return is no longer labelled as a refund.

- **Retry-sweep regression:** Added tests for `buildD1ReadyCouponReconciliationQuery` proving its owner-scoped coupon/leg join, pending parent status, complete terminal-leg readiness (or a known lost leg), variable-leg JACKPOT bounds (3–20), non-JACKPOT target leg count and bounded sweep limit. Latest CI confirms these tests pass.

- **Checkpoint scope:** The Statistics headline remains the full official ledger, while the MAIN/MEGA/JACKPOT/TADZIA/TEST cards follow the clean-history rule. Legacy EXTRA remains excluded rather than being folded into MEGA.

This section records the earlier CI baseline before the retry-sweep regression test was added. The latest result is **856 tests** as recorded in "Automated verification" above.


GitHub Actions PR CI run: [50879063608](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50879063608) — **SUCCESS** for the exact code head above.

- Test files: **83 passed**
- Tests: **854 passed**
- TypeScript: PASS
- Production build: PASS
- Cloudflare Cron/scheduled handler: PASS
- Wrangler Worker bindings dry-run: PASS
- Supabase Edge Function type-check and D1/import validation: PASS

Documentation-only revisions after the code head have also passed their own PR workflows (including [50879406682](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50879406682) and [50879842796](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50879842796), both SUCCESS with 83 files / 854 tests). The current revision of this checkpoint remains documentation-only and is validated by its own PR workflow.

## Preview deployment verification — 2026-12-21

- Cloudflare PR preview bot reports **Deployed** for the exact current branch HEAD `6b14fa154dedd4484743fb60547e8dbefdae76b2` (deployment id `9f971920-f6e2-484c-a5e0-5a4d9603b534`). Preview URL: https://9f971920-moneyball-global.damianwalus3.workers.dev.
- Public unauthenticated fetch of the preview root returned `login_required`; the Statistics API returned HTTP 401. This confirms the preview is reachable behind authentication, but does not validate authenticated pages or coupon settlement.
- A probe of `/api/health` returned HTTP 404; this path is not a valid health check and must not be used as evidence of worker health.
- Vercel's GitHub bot reported its deployment blocked by the free-tier daily limit (`api-deployments-free-per-day`, retry after 24 hours). This does not invalidate the successful Cloudflare Worker preview.
- The PR discussion currently contains only deployment-bot comments; no human approval/review is recorded. PR #395 remains Draft/open and has not been merged.
- An attempt to inspect the Cloudflare dashboard through the connected browser could not start because the browser automation wallet balance is $0.00. No dashboard settings, production resources, or user data were changed.
- Remaining final gates are unchanged: human review/approval of the full 59-file PR, approved merge, production deployment/schema verification, authenticated Android E2E for a real due fixture and actual coupon settlement, scheduled `automatic_results_sync` evidence, and live Statistics/Coupons/Tracker/Bankroll checks.

## Final verification update — 2026-12-21 (current branch head)

- Current code change for the History finance panel: commit `04dddbf92dae04f603f67c30933517d95882795b`. The History component now passes both `recorded_stake` and `stake_transaction_count` from the D1 coupon ledger into `getCouponLedgerFinancials`; the previous mapping passed only the return ledger fields and incorrectly marked complete settled coupons as financially incomplete.
- Exact-head PR CI run [50884875227](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50884875227): **SUCCESS** — 83 test files / **856 tests passed**, Supabase Edge type-check PASS, TypeScript PASS, production build PASS, generated Cloudflare Cron/scheduled-handler validation PASS, Wrangler Worker bindings dry-run PASS.
- Exact-head Cloudflare PR preview build [6a1f7bb1-c137-4fd3-ae42-dfeae58e6ac1](https://dash.cloudflare.com/5d274d1150c777509deda34bef183448/workers/services/view/moneyball-global/production/previews/fix-match-analysis-integrity-audit-20261221/builds/6a1f7bb1-c137-4fd3-ae42-dfeae58e6ac1): **SUCCESS / Deployed** for commit `04dddbf92dae04f603f67c30933517d95882795b`. This is a PR preview, not production.
- Financial page audit: `Bankroll` reads the latest persisted `balance_after`; coupon settlement, cancellation and manual bankroll mutations rebuild running balances across the full owner ledger. The API's 500-row cap limits visible ledger history, not the latest persisted balance. `Kupony`, `Historia`, `Panel` and `Statystyki` use actual stake/return ledger data; missing or inconsistent ledger entries remain explicitly incomplete and are not replaced with forecast `potential_return`. `Tracker` is source/decision audit, not a financial balance screen. `Ustawienia` exposes the read-only result-sync health summary.
- Coupon-generator ordering in the current code is MAIN → JACKPOT → MEGA → TADZIA. Older checkpoint text describing MEGA before JACKPOT is superseded by the current code and its high-priority JACKPOT fixture reservation.
- PR #395 has been marked **Ready for review**. The authenticated GitHub identity is also the PR author, so GitHub does not allow that same identity to submit an approving review. No independent human review is recorded. The current head is mergeable and main has no configured branch protection; manual code review and CI are complete, but this is not represented as a GitHub APPROVE review.
- Production deployment is triggered by the repository's `.github/workflows/deploy-cloudflare.yml` after merge to `main`. That workflow applies and verifies the four production D1 schemas, deploys the Worker, and checks production health. No production merge/deploy is claimed in this checkpoint until the workflow reports success.
- Outstanding end-to-end gates: read the production `automatic_results_sync` row after the production deployment and a scheduled cron boundary; verify a real completed fixture, verified score, prediction and coupon-leg settlement, exactly one corresponding return transaction and resulting balance; test the authenticated app and financial screens in a real Android session. No Android device/session is available to this verification run, so Android E2E is **not performed**. Do not mark the project 100% complete until these gates pass.

## Production release verification — 2026-12-21

- PR #395 was squash-merged to `main` at 2026-12-21 19:56:07 UTC. Merge commit: `7d2ca1f0188293cfd68848c158441685e7afcc31`.
- Exact merged commit CI: 83 test files / **856 tests passed**, Supabase Edge type-check PASS, TypeScript PASS, production Cloudflare build PASS, generated Cron/scheduled-handler validation PASS and Wrangler bindings dry-run PASS.
- Production Cloudflare workflow [50885865203](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50885865203): **SUCCESS**. Worker URL: https://moneyball-global.damianwalus3.workers.dev. Production Worker version: `dafd215e-6774-4e8f-84db-12f353c100ef`.
- All four production D1 databases passed the post-deploy health gate: main, predictions_a, predictions_b and odds each **17/17 migrations**, ready=true and no missing tables. Durable migration markers core, predictions_a, predictions_b, odds_dependencies and provider_odds are all `complete`; `user_data_migrated=true`. `production_cutover=false` remains intentionally unchanged pending authenticated Android E2E and rollback gates.
- Public production `/login` page responds and renders MONEYBALL GLOBAL 2.0 in Polish. The public `/api/d1/health` endpoint responds successfully.
- Financial integrity snapshot at post-deploy health read: 2 official coupons settled in the last 24 hours; one win has exactly one correct return and one loss has no return. Missing required returns=0, duplicate return coupons=0, return amount mismatches=0, stake transaction count mismatches=0, bankroll balance mismatches=0 and missing bankroll balances=0.
- **Result sync remains PARTIAL.** The newest row visible at the post-deploy health read is scheduled `2026-12-21T19:30:46Z`, completed `2026-12-21T19:31:08Z` (before the production Worker deployment at 19:57:31Z): 337 due matches, 4 provider dates, 40 verified results saved, 1 dual-source confirmation, 0 predictions settled and 0 coupons settled. API-Football was skipped because shared cooldown state returned `COOLDOWN_STATE_UNAVAILABLE`; ESPN reported 12 unmapped competition labels; TheSportsDB hit its query budget (276 unconfirmed candidates). The next scheduled invocation of the newly deployed Worker has not yet been observed in this verification.
- Current read-only coupon diagnostics: 2 active MEGA coupons, both structurally complete but still with pending legs; 5 pending coupon legs are attached to terminal matches without a verified result and have no recent Highlightly observation. They must not be force-settled or marked void without a verified provider result.
- Vercel preview is still subject to the free-tier deployment quota. Production target is Cloudflare and is successfully deployed; the Vercel preview failure does not invalidate the Cloudflare release.
- **Android E2E remains NOT PERFORMED.** The authenticated Android user session and physical device interaction are not available to the verification tools used here. Do not mark the project 100% complete until the newly deployed Cron run is observed, a real due fixture settles its prediction and coupon leg with exactly one correct ledger transaction, and the authenticated Android coupon/history/bankroll/statistics screens are checked.

## Scheduled runtime follow-up — 2026-12-21 20:00 UTC

- Production health was read again after the 20:00 UTC Cron boundary. The deployed Worker recorded a real scheduled invocation at `2026-12-21T20:00:46.000Z`; it completed at `2026-12-21T20:02:57.229Z` with status **partial**. This confirms the scheduled handler was invoked and completed on production; it does not confirm successful coupon settlement.
- Run summary: 403 due matches, 4 provider dates, **103 verified results saved**, 1 dual-source confirmation, 0 predictions settled, 0 coupons settled. 641 predictions were found; 0 pending predictions were seen for the processed match batch; 370 rejected pending predictions were ignored. Five coupon legs were found during match processing but none were pending for those processed fixtures.
- Provider errors: API-Football requests were skipped because the shared cooldown-state read returned `COOLDOWN_STATE_UNAVAILABLE` (cooldown marker until `2026-12-21T20:05:46.422Z`); 11 ESPN competition labels were unmapped; TheSportsDB returned HTTP 429 for one fixture and exhausted its 8-query run budget (255 additional candidates unconfirmed by that cap).
- Read-only coupon diagnostics still show five pending coupon legs attached to terminal matches without a verified result and without a recent Highlightly observation. Two active MEGA coupons remain structurally complete with pending legs; no reconciliation is currently ready. No result or payout has been fabricated.
- Finance integrity counters remain clean: two official settlements in the 24-hour window, one correct win return, one loss without return, zero missing required returns, zero duplicate returns, zero amount/stake mismatches and zero balance mismatches/missing balances.
- A documentation-only main update triggered a second successful production workflow; Worker version after that deploy: `f98e6c95-dd88-4a51-8ea5-17a8fdb5f0ff`. It contains no code changes relative to the PR #395 release. All four D1 databases remain 17/17 and ready.
- The result scheduler therefore is **invoking and completing**, but remains **PARTIAL**. The next code-level priority is diagnose why the shared API-Football cooldown query fails closed and improve supported competition/provider coverage without relaxing dual-source agreement or result-matching rules. Android E2E and the actual coupon-ledger settlement gate remain uncompleted.


## Additional Bankroll UI tie-order audit — 2026-12-21

A final ledger audit found that the D1 bankroll endpoint orders rows by occurred_at DESC, id DESC, and the reconciliation SQL rebuilds balance_after in ascending occurred_at, id order. The shared UI helper bankrollBalance previously sorted only by occurred_at. Because coupon stake and return rows can be written with the same timestamp, stable sorting followed by reversing the array could select the lower-ID (earlier ledger) balance from that timestamp.

A follow-up branch corrects the UI ordering to occurred_at ASC, id ASC.

A regression test uses three same-timestamp rows (deposit, stake, return) and asserts that the latest ID balance_after=108.70 is selected regardless of whether the source array arrives DESC or shuffled.

This is a read/display-only fix. It does not update, reorder or rewrite stored transactions. It aligns UI lookup with the existing D1 ledger recalculation and /api/d1/bankroll ordering.

The authenticated Android Bankroll screen still requires a real session test after release.
