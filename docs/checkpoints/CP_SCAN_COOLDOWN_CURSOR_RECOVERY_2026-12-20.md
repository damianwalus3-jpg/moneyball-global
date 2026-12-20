# CP — Scan cooldown and odds cursor recovery — 2026-12-20

## Problem observed
Android screenshot at 21:50 Brussels showed `SCAN_COOLDOWN_ACTIVE` while the local browser odds cursor displayed page 34/49. The preceding screenshot at 21:48 displayed 24/47.

## Root cause
- The browser stores its odds pagination cursor after each provider page, before the D1 scan POST has been accepted.
- The D1 route correctly rejects a second scan while the latest same-day scan is still `started` and younger than ten minutes.
- Because the rejection happened after the browser had fetched additional pages, the local cursor could move ahead of the last D1-committed partial scan. Those fetched pages were not part of the rejected payload and could be skipped on the next attempt.

## Changes in this patch
- Check the latest authenticated D1 scan state before making more API-Football requests; show a useful retry time when a scan is already running.
- Reconcile an ahead-of-server local cursor from the latest completed partial scan note (`API-Football: checked_partial` and `kursy strony: N/T (częściowo)`).
- Snapshot the cursor before fetching. Restore it whenever provider preparation or the D1 POST fails, so a rejected request cannot silently advance the saved page.
- Add unit tests for partial-scan cursor rewind, rejection of unsafe rewind from running/failed scans, and cursor snapshot restoration.

## Safety / preserved behavior
- No cooldown is bypassed.
- API-Football quota checks remain in force.
- No bookmaker quote is treated as saved until D1 accepts the scan.
- Existing MAIN, MEGA and JACKPOT generation rules are unchanged.

## Verification
- Automated CI and production deployment are pending this PR.
- After deployment, open Mecze and press Continue once. If a scan is still running, the app should show the retry time without fetching more provider pages. Once it completes, the local cursor should be reconciled to the latest D1-committed partial page before resuming.
