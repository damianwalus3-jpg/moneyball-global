# CP — Scan cooldown and odds cursor recovery — 2026-12-20

## Problem observed
Android screenshot at 21:50 Brussels showed `SCAN_COOLDOWN_ACTIVE` while the local browser odds cursor displayed page 34/49. The preceding screenshot at 21:48 displayed 24/47.

## Root cause
- The browser stores its odds pagination cursor after each provider page, before the D1 scan POST has been accepted.
- The D1 route correctly rejects a second scan while the latest same-day scan is still `started` and younger than ten minutes.
- Because the rejection happened after the browser had fetched additional pages, the local cursor could move ahead of the last D1-committed partial scan. Those fetched pages were not part of the rejected payload and could be skipped on the next attempt.

## Changes released in PR #372
- Check the latest authenticated D1 scan state before making more API-Football requests; show a useful retry time when a scan is already running.
- Reconcile an ahead-of-server local cursor from the latest completed partial scan note (`API-Football: checked_partial` and `kursy strony: N/T (częściowo)`).
- Snapshot the cursor before fetching. Restore it whenever provider preparation or the D1 POST fails, so a rejected request cannot silently advance the saved page.
- Add unit tests for partial-scan cursor rewind, rejection of unsafe rewind from running/failed scans, and cursor snapshot restoration.
- Existing MAIN, MEGA and JACKPOT generation rules are unchanged.

## Safety / preserved behavior
- No cooldown is bypassed.
- API-Football quota checks remain in force.
- No bookmaker quote is treated as saved until D1 accepts the scan.
- No changes were made to coupon thresholds or staking.

## Verification and release
- PR #372 merged to `main` as commit `1d2100b321815fcf5c0081cae00da7e53d159c85`.
- PR CI run `50678794132`: SUCCESS on commit `73a232adb7d97ff066a11f532c0e9ef49fa5838e`.
- Main CI run `50678929103`: SUCCESS.
- Cloudflare deploy run `50678929064`: SUCCESS.
- Cloudflare Worker version: `36aea353-83b2-48d8-830a-5217a6661713`.
- Live production `/api/d1/health`: `ok=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds each ready with 16/16 migrations and no missing tables.
- Public `/login` page loads and reports MONEYBALL GLOBAL 2.0.

## Remaining real-device check
- Authenticated Android E2E could not be executed from the available browser session. The user must reload the Moneyball page and exercise the continuation once to confirm the saved local cursor is reconciled against their authenticated D1 scan record.
- A successful CI/deployment and public health check do not prove that the user's current 34/49 cursor has already been reconciled, nor that all remaining odds pages are imported. Verify the resulting scan details before claiming complete odds coverage.
- The automatic results-sync section of the health snapshot was separately marked partial due provider cooldown/mapping/availability issues. This is unrelated to the manual scan cooldown fix and is not claimed as resolved.
