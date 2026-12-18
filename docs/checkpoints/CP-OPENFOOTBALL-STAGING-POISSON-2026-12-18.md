# Checkpoint: OpenFootball archive + staging Poisson validation — 2026-12-18

## Current state

- Repository: `damianwalus3-jpg/moneyball-global`
- Branch: `feature/openfootball-free-archive-import`
- PR: #293 — Add independent OpenFootball history importer to shared D1 archive
- PR remains **OPEN / DRAFT**. Do not merge or deploy to production from this checkpoint.
- Latest checkpoint code path includes the preview-only archive backtest probe and preview-aware health labels.

## Isolated Cloudflare staging

Four separate D1 staging databases were created in Western Europe and are used by Cloudflare Preview:

- `moneyball-preview-main`
- `moneyball-preview-predictions-a`
- `moneyball-preview-predictions-b`
- `moneyball-preview-odds`

Verification:
- Account inventory: 9 of 10 D1 database slots in use (one remaining on the observed Free-plan limit).
- All four staging databases: 13/13 migrations applied.
- Required archive/import tables present on all four databases.
- Preview health returned HTTP 200.
- Preview-only `PREVIEW_IMPORT_TOKEN` was created for the controlled test and successfully deleted at the end of the workflow.
- The Preview health endpoint now labels the resources as staging databases when `APP_ENV=preview`; production labels remain unchanged. The health CI check asserts these staging labels.

## OpenFootball archive import

Configured source catalogue:
- 2024/25: 19 league files.
- 2025/26: 19 league files.
- 2026/27: 8 available league files.
- Total: 46 selected league-season files across 3 seasons.

Latest completed full staging verification:
- 46/46 league-seasons marked complete.
- 11,259 unique OpenFootball fixture rows.
- 11,259/11,259 rows have complete full-time score pairs.
- No importer errors were reported.
- Cursor reached the end of the selected queue.
- A deterministic replay of `2024-25/at.1.json` imported the same 194 fixtures twice; the final count remained 194 for that league-season, with one completed season row and the durable cursor advanced.
- League IDs are deterministic by league code rather than season path, so the same domestic league retains the same league ID across seasons. A regression test covers this.

The importer remains bounded to one file per Preview probe and at most three files per scheduled Worker run. Date-only results are stored at end-of-day UTC to avoid same-day look-ahead.

## Read-only archive-to-Poisson test

A Preview-only, token-protected endpoint ran `runD1EuropeanArchiveBacktest` against the staging D1 database with a synthetic owner ID that has no personal match history. The endpoint performs reads only.

Latest observed response:
- Archive fixtures available: 11,259.
- Archive results available: 11,259.
- Target fixtures: 64.
- Targets with archive history: 64.
- Chronological archive-history links: 1,194.
- Archive matches used by the prediction engine: 1,132.
- Archive-augmented predictions: 61.
- Archive prediction coverage: 95.3%.
- Archive-only accuracy: 49.2%.
- Brier score: 0.6286.
- Log loss: 1.053.
- Calibration error: 0.0487.
- Reliability: `small_sample`.

### Interpretation limits

This confirms that the imported archive is being read, chronologically filtered and used by the Poisson prediction path. It does **not** establish that the archive improves forecast quality:
- The staging owner has no personal verified match history, so baseline predictions = 0.
- Paired fixtures = 0; there is no valid paired improvement estimate.
- This test has no historical bookmaker odds, so it cannot produce ROI or EV profitability.
- The 61 predictions are a small sample; do not change prediction thresholds or coupon strategy based on these figures.

## CI / runtime verification

At the previous tested code head `0e62405a06f282d8e5c7c6b18c2267c89bea55f9`:
- Moneyball CI: SUCCESS (Vitest, Supabase Edge checks, TypeScript, build, Cron handler verification and Wrangler Worker bindings dry-run).
- Preview staging workflow: SUCCESS (health, four D1 schemas, controlled import, idempotency, full archive, read-only Poisson backtest, token cleanup).
- Staging provisioning workflow: SUCCESS.

Latest follow-up commits:
- `4e337e899cf718577633aa1ed163568d435f9503`: Preview-aware D1 names in health response.
- `8ddeb3d7ddc2ce3ad84b73d96ebd0d3cfc84aa27`: assert staging labels in Preview health CI.
- CI/Preview checks for this latest head are running and must be confirmed before treating the health-label fix as complete.

## Production safety

- No production D1 database was migrated by this branch.
- No OpenFootball rows were imported into production.
- No coupon, odds, settlement, bankroll or owner-history data was modified.
- No prediction formula, approval threshold or coupon-generation behavior was changed.
- No production cutover was performed.

## Next gates

1. Confirm CI and Preview health checks for commit `8ddeb3d7ddc2ce3ad84b73d96ebd0d3cfc84aa27`.
2. Build a meaningful paired chronological benchmark with a verified baseline history; do not claim uplift from the empty-owner staging probe.
3. Validate shared archive visibility and sign-in from both Android devices.
4. Only after explicit approval and all staging gates pass, consider production migration 0013 and controlled production import.
