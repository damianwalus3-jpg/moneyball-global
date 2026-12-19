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
- The Preview health endpoint labels resources as staging databases when `APP_ENV=preview`; production labels remain unchanged. The latest health CI response confirmed all four `moneyball-preview-*` labels, each with 13/13 migrations and no missing tables.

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

At the final tested code head `4a0880092d98c7022beb0cd7a28865405081bb4b`:
- Moneyball CI run `50318425355`: SUCCESS (Vitest, Supabase Edge checks, TypeScript, build, Cron handler verification and Wrangler Worker bindings dry-run).
- Preview staging workflow run `50318425524`: SUCCESS (health with staging-name assertions, four D1 schemas, controlled import, idempotency, full archive, read-only Poisson backtest, token cleanup).
- Staging provisioning workflow run `50318425190`: SUCCESS.
- D1 capacity inspection run `50318425199`: SUCCESS.
- Preview health returned HTTP 200 and explicitly identified all four `moneyball-preview-*` databases.

## Production safety

- No production D1 database was migrated by this branch.
- No OpenFootball rows were imported into production.
- No coupon, odds, settlement, bankroll or owner-history data was modified.
- No prediction formula, approval threshold or coupon-generation behavior was changed.
- No production cutover was performed.

## Next gates

1. Build a meaningful paired chronological benchmark with a verified baseline history; do not claim uplift from the empty-owner staging probe.
2. Validate shared archive visibility and sign-in from both Android devices.
3. Only after explicit approval and all staging gates pass, consider production migration 0013 and controlled production import.


## Latest repeat verification and production schedule guard — 2026-12-18

Latest application-code head: `eb4406b2683755d36c9ed1883365b64102de9afb`.

- Added an explicit production safety gate to the OpenFootball scheduled handler. Preview is allowed for controlled staging; outside Preview the cron runs only when `OPENFOOTBALL_ARCHIVE_ENABLED` is exactly `true`. With the variable absent, a production deployment does not begin automatic OpenFootball imports.
- Added regression tests for Preview allowance, production default-off and exact literal opt-in.
- Moneyball CI run `50374215235`: SUCCESS — 68 test files, 569 tests; Supabase Edge checks, D1 migration utility validation, TypeScript, build, generated Cron verification and Wrangler bindings dry-run all passed.
- Preview staging verification run `50374215002`: SUCCESS on the latest application-code head. Preview health identified the four isolated staging D1 databases, all with 13/13 migrations and no missing tables.
- The repeat import again completed 46/46 league-seasons over 3 seasons, with 11,259 unique fixtures and 11,259 complete full-time result pairs.
- Idempotency replay again kept the Austrian Bundesliga 2024/25 count at 194 unique fixtures after two imports.
- Read-only Poisson probe again returned 1,194 chronological history links, 1,132 archive matches used and 61 archive-augmented predictions (95.3% coverage). Baseline predictions and paired fixtures remained 0; no forecast uplift, ROI or EV profitability is established.
- The one-time Preview import token was removed successfully.
- Staging provisioning run `50374214651` and capacity inspection run `50374214822`: SUCCESS. Production data migration run `50374214654`: SKIPPED.
- PR #293 remains OPEN / DRAFT. No production migration, production archive import or cutover occurred.


## Synthetic paired archive ablation and latest complete validation — 2026-12-18

Latest fully validated head: `34e3bc5e7ca639caf98354366671609fc779d8c8`.

The Preview workflow now runs a second, read-only paired benchmark that constructs a **synthetic limited-history baseline** from at most four prior public archive results per target team, then compares it against the fuller shared archive on the same chronological target fixtures. This does not read actual owner history, does not write database rows and does not change the live prediction pipeline.

Latest benchmark response from Preview run `50378764367`, job `155425965180`:
- 64 chronological target fixtures were evaluated.
- 61 fixtures had valid predictions from both variants; paired sample = 61.
- Limited-history baseline (up to 4 previous games/team): accuracy 42.6%, Brier 0.6563, log loss 1.0925, calibration error 0.1377.
- Full archive variant: accuracy 49.2%, Brier 0.6286, log loss 1.053, calibration error 0.0487.
- Paired deltas: accuracy +6.6 percentage points; Brier improvement 0.028; log-loss improvement 0.040; calibration-error improvement 0.089.
- Reliability label: `moderate_sample` (61 paired targets).

Interpretation: this is an encouraging controlled **synthetic public-archive ablation** showing that fuller history improved these four offline metrics on this 61-match sample. It is not proof of account-level improvement or profitability. No historical bookmaker odds are available, so ROI/EV cannot be assessed. The sample is still modest and must not trigger automatic threshold, stake or coupon-strategy changes.

The workflow initially hit Cloudflare D1 error 7429 when the ordinary archive backtest and the synthetic paired benchmark executed within the same 10-second resource window. Added a 15-second settling step before the second read. The subsequent complete Preview run passed end-to-end, including token deletion.

Latest CI / staging runs on head `34e3bc5e7ca639caf98354366671609fc779d8c8`:
- Moneyball CI run `50378764426`, job `155425162857`: SUCCESS — 68 test files, 571 tests, Supabase Edge checks, D1 utility validation, TypeScript, build, generated Cron verification and Wrangler Worker dry-run.
- Preview staging verification run `50378764367`, job `155425965180`: SUCCESS — Preview health, one-file import, 194-row idempotency replay, full archive, standard Poisson probe, 15-second D1 read-window pause, synthetic paired benchmark and one-time token cleanup.
- Preview provisioning run `50378764350`, latest retried job `155425980595`: SUCCESS — four staging databases retained at 13/13 migrations; already-current schema skipped redundant DDL.
- D1 capacity inspection run `50378764383`, job `155425162973`: SUCCESS.
- Production data migration run `50378764338`: SKIPPED.
- Cloudflare Preview deployment for the validated head was reported `Deployed`; the workflow successfully resolved the current commit's Preview URL and health endpoint returned HTTP 200.

## Release status after synthetic benchmark

- PR #293 remains OPEN / DRAFT; do not merge until the remaining live application check is complete.
- The shared archive and the archive-to-Poisson path are verified in isolated Preview.
- The paired benchmark gate now has an initial synthetic public-data comparison; a user-history paired evaluation is still separate and has not been run.
- Manual sign-in and shared-archive visibility on both Android devices have not been independently tested in this environment.
- Production D1 migration 0013, production archive import, production cron opt-in and cutover remain untouched.
- The production scheduled importer remains disabled by default; only the exact Worker variable `OPENFOOTBALL_ARCHIVE_ENABLED=true` opts it in outside Preview.


## 10-vs-20 history depth verification — 2026-12-19

Latest verified Preview workflow:
- Run: `50461827913`
- Job: `155702937340`
- Result: SUCCESS; all 20 workflow steps completed.
- Preview health: HTTP 200; four isolated staging D1 databases, each 13/13 migrations.
- Import: 46/46 league-seasons complete across 3 seasons.
- Archive integrity: 11,259 unique fixtures; 11,259 complete full-time result pairs.
- Idempotency: the same 194-fixture Austrian file was imported twice; final unique count remained 194.
- Standard chronological Poisson probe: 64 targets, 61 archive-augmented predictions (95.3% coverage), 2,219 history links, 1,158 archive matches used. Owner baseline had 0 predictions because the synthetic staging owner has no personal verified history; therefore this probe cannot establish paired uplift.
- Synthetic paired 4-vs-fuller-archive comparison: 61 identical chronological targets. Limited history accuracy 42.6%, Brier 0.6563, log loss 1.0925, calibration error 0.1377; fuller archive accuracy 47.5%, Brier 0.6308, log loss 1.0562, calibration error 0.0438. This is a small synthetic public-data ablation, not owner history or ROI evidence.
- New 10-vs-20 comparison on the same 61 chronological targets:
  - 10 matches: accuracy 47.5%, Brier 0.6308, log loss 1.0562, calibration error 0.0438; 1,158 archive-match uses.
  - 20 matches: accuracy 45.9%, Brier 0.6378, log loss 1.0592, calibration error 0.0774; 2,101 archive-match uses.
  - 20-vs-10 deltas: accuracy -1.6 percentage points; Brier improvement -0.007; log-loss improvement -0.003; calibration-error improvement -0.034 (negative values indicate worse performance under the response's metric convention).
  - Reliability: moderate sample (61 paired targets).
- Conclusion: retain the live 10-match default. The 20-match experiment performed worse on all four reported metrics; do not promote it.
- Preview one-time import token was removed successfully.
- Production migration/cutover/import remained untouched.

## Accuracy work priorities

1. Preserve leakage-safe chronological walk-forward evaluation and compare all candidate changes on identical target fixtures.
2. Keep the 10-match live baseline until a stronger benchmark supports a change.
3. Next research experiments should isolate one change at a time: recency weighting; opponent-strength adjustment; home/away shrinkage when venue samples are sparse; probability calibration. Each experiment must report coverage, accuracy, multiclass Brier, log loss and calibration error.
4. Expand the target sample across additional eligible European fixtures/seasons before treating small-sample differences as robust.
5. Add historical odds only if legitimately available and time-aligned; only then evaluate market-specific EV and ROI.
6. Do not equate higher hit rate with profitability, and do not alter coupon thresholds, stake sizes or production behavior based on synthetic public-archive results alone.
