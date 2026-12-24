# MONEYBALL GLOBAL — G3 D1 archive read hardening

Date: 2026-12-24 (Europe/Brussels)
Branch: `fix/global-g3-d1-archive-resource-guard-20261224`
Base production commit: `1ae244810f49cf04d6868339519fd0a3eab11f41`

## User-visible evidence

The Android GLOBAL page showed:
`EUROPEAN_ARCHIVE_TARGET_HISTORY_FAILED:<fixture IDs> [GLOBAL_MODEL_VALIDATION_FAILED]`

The sequence such as `401,402,...` is the internal fixture-ID list attached to the failing archive batch, not HTTP status codes. The endpoint wraps this read failure as a G3 validation error. The screenshot does not prove a login failure; a D1 resource-limit failure must not tell the user to log in again.

## Confirmed code path

- Authenticated `/api/d1/scan/global-model-validation` loads owner-verified GLOBAL targets and invokes `readGlobalOwnerArchiveHistoryForBenchmark`.
- The archive reader builds target-scoped SQL statements in groups of up to 20 targets, then previously submitted up to 20 SQL statements in one D1 batch (up to 400 target fixtures in one transaction burst).
- When D1 rejected the batch, the code returned every target fixture ID and the raw failure text. It did not retry, and it did not include a safe diagnostic category.
- The report also attempted archive and historical odds reads for samples already marked truncated, even though truncation independently blocks G3.

The observed failure is consistent with D1's resource-window overload. The screenshot does not isolate a single SQL statement as the sole cause; this patch reduces the burst and avoids reads whose results cannot change the gate.

## Changes in this branch

1. **Smaller, paced D1 archive batches:** at most five SQL statements per D1 batch, with a 200 ms pause between batches. Each SQL statement retains its existing target set, per-target kickoff cutoff, source provenance and 17-match GLOBAL history cap.
2. **Target filtering:** the authenticated endpoint passes only rows that satisfy the existing senior-men GLOBAL eligibility check as benchmark targets. The full owner history remains available to the model as historical input.
3. **Truncated sample short-circuit:** when the 2,500-row source cap is reached, the report remains blocked as before and skips archive/history-odds reads that cannot change that result.
4. **Safe error reporting:** D1 resource-window errors become `D1_RESOURCE_LIMIT`; timeout/schema/other query errors get safe categories. Target fixture IDs and raw DB messages are no longer sent to the browser.
5. **Clearer UI copy:** the G3 error panel recommends retrying after a brief pause; it recommends re-login only for `UNAUTHENTICATED`.

## Preserved rules

- The full owner-verified + shared GLOBAL archive history merge remains enabled for every eligible target. No 17-match target is skipped based only on owner history.
- 2024+ cutoff, strict past-only target kickoff, same-country/competition filtering, minimum four history matches per team, maximum seventeen matches and original model/market thresholds are unchanged.
- G3, G4 and G6 remain independent gates. `GLOBAL_COUPON_GENERATION_ENABLED=false` remains unchanged.
- No provider requests, odds, forecasts, coupons, settlements, wallet entries or bankroll records are written by this read-only diagnostic repair.
- EUROPA behavior is not intentionally changed.

## Verification required

- Archive integration tests: per-target cutoff and provenance remain intact.
- Regression test: D1's ten-second resource-window overload is reported as `D1_RESOURCE_LIMIT`, without fixture IDs and without an unsafe retry.
- G3 benchmark tests: 120 target cutoffs remain represented; statements are submitted in 5+1 D1 batches.
- Full Moneyball CI and Cloudflare Worker deployment must pass for the exact PR head.
- Final acceptance still requires the user to press **Odśwież G3** in the authenticated Android panel after deployment. A green build/deploy alone does not prove the live authenticated report succeeds.

Do not mark G3 passed or enable GLOBAL coupon writes from this infrastructure repair alone.
