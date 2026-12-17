# Checkpoint — D1 CSV scan import cutover — 2026-12-17

## Baseline
- Repository: `damianwalus3-jpg/moneyball-global`, branch `main`.
- Current main baseline at branch creation: `60f9f5e28beff38ee66c5fbd812e540bc6eee93a`.
- Existing manual scan import path used `src/lib/scan-import-service.ts` and generic `src/lib/db.ts` methods backed by Supabase. It also loaded the entire matches table through `tableQuery("matches")` for client-side duplicate checks.
- Active branch: `feat/d1-scan-csv-import-20261217`.

## Changes
- Add authenticated `POST /api/d1/scan/import`.
- D1 server endpoint recomputes match identities (does not trust client-supplied keys), validates only European senior men's domestic league fixtures, and requires `gender=men`.
- Existing matches are queried by Brussels kickoff day and matched by the same canonical match key as CSV preview.
- Existing predictions are checked across main + prediction shard A + prediction shard B using `match_id/model_version/market/selection`; duplicates are skipped.
- New matches, scan runs and imported predictions are inserted into D1 only. Predictions are created in the operational D1 database to preserve coupon/odds foreign-key references.
- Imported match rows are marked `CSV import`; the user-entered source label is kept on the scan run.
- CSV dialog no longer preloads the complete matches history or calls the old Supabase scan import service.
- Generic mutation cache invalidation now refreshes D1 match page, scan status, dashboard, coupon page and statistics after a successful import.
- Parser rejects missing/non-men gender and out-of-scope competitions at preview time.

## Rules kept
- Candidate threshold strictly greater than 65%, not 75%.
- Fixed virtual stake €5.
- No changes to API-Football fixture/odds responsibilities or FootyNomad + ESPN dual-source results logic.
- No automatic coupon rules changed; EV remains at least +3%, fresh confirmed prematch odds remain required.
- Existing match/prediction/coupon/odds/bankroll records are never overwritten by the CSV import path.

## Validation
- Tests added for canonical match identity, duplicate fixture handling, existing prediction deduplication, missing prediction-match association, European senior men's scope and strict >65% threshold.
- CI/deploy validation pending for this branch. Do not mark the D1 CSV import released until Moneyball CI, TypeScript, build, Wrangler dry-run and Cloudflare Workers Build pass.
- Android smoke test remains necessary after deployment: open Mecze > Import CSV; verify duplicate fixtures/predictions are skipped and the scan appears from D1.

## D1 provider odds migration — separate workstream
- Last fully verified count is 200,000 / 219,022 (run #50170418407).
- Final 19,022-row import is active in run #50171981672, triggered from the cursor after 200,000 on `ops/d1-migration-provider-odds`.
- Do not claim final completion until source count reaches exactly 219,022, source-ID pages match and `PRAGMA foreign_key_check` reports zero violations.

## Cutover boundary
- Supabase is intentionally not shut down. Keep it available for rollback until all data, authentication, every app route, owner-scoped writes, Android E2E and rollback gates pass.
- Do not change `production_cutover=false` or `user_data_migrated=false` before independent final verification.
