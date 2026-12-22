# GLOBAL history FK diagnosis — 2026-12-22

## Production state
- Repository: `damianwalus3-jpg/moneyball-global`, branch: `main`.
- Latest code commit: `00039ad511f4ced649b5baf4c8a5273925b3d320`.
- Cloudflare Worker version: `052fa0b7-dd03-4b42-98a1-bb8bd17941d5`.
- Moneyball CI run `51080163627`: SUCCESS; 92 test files, 1086 tests PASS.
- Cloudflare deploy run `51080163600`: SUCCESS.
- Production D1 health: main, predictions_a, predictions_b and odds all READY; 17/17 migrations; no missing tables.
- `production_cutover=false` remains unchanged. Supabase rollback stays preserved.

## Confirmed diagnostics
Authenticated production diagnostics showed:
- owner_exists = true.
- GLOBAL history matches = 0; GLOBAL history results = 0.
- foreign_keys_enabled = true.
- foreign_key_violations = [].
- related_triggers = [].
- diagnostics_complete = true.
- matches has owner_id FK to app_users and nullable scan_run_id FK to scan_runs.
- match_results has owner_id FK to app_users and match_id FK to matches.

The user executed `/api/d1/scan/history-diagnostics?probe=1` on production. All checks passed:
- matches_batch.ok = true.
- parent_verification.ok = true.
- match_results_batch.ok = true.
- result_upsert_verification.ok = true.
- failure_stage = null.
- cleanup_ok = true.
- remaining_probe_matches = 0.
- remaining_probe_results = 0.

This proves that the underlying production FK relationships and a two-batch match/result insert sequence including the ON CONFLICT upsert work with synthetic rows. It does NOT prove that the real provider history payload passes the importer's own data/batch path. Do not claim the original issue is fixed yet.

## Additional observability fix
Cloudflare D1's documented `D1Result` contains an `error` field when an individual statement fails. The application previously discarded this detail in `runD1StatementBatches`.
- `D1Result` now models optional `error?: string`.
- `runD1StatementBatches` reports `batch_offset`, `statement_index`, global `statement_offset`, and the native bounded D1 error.
- Regression tests cover both failure in the first batch and failure in a later batch.
- This identifies the exact failed statement position without exposing bound values or match data.

## Current API cooldown
Production health at 2026-12-22 15:20 Europe/Brussels reports a shared API-Football cooldown until `2026-12-22T14:30:46.000Z`, i.e. 15:30:46 Europe/Brussels. The cooldown source is `results_sync`. Do not trigger a scan before that time.

## Next acceptance step
After the cooldown has expired, perform exactly one authenticated Android scan:
- Open Moneyball > Mecze > Global Beta.
- Keep the optional API-Football history completion enabled.
- Start `Uruchom Global Beta + historię` once.
- Do not retry repeatedly.
- Capture the response stage. New stage names distinguish `PERSIST_GLOBAL_OR_EUROPE_HISTORY_MATCHES` and `PERSIST_GLOBAL_OR_EUROPE_HISTORY_RESULTS`; a batch-level failure will now also report the exact batch and statement index.
- If successful, verify saved history counts and rerun G3 benchmark. If failed, use the exact stage and statement offset to correct the failing payload or statement.

## Safety and scope
- Keep GLOBAL in analysis-only mode. No GLOBAL coupon generation, bankroll writes, or settlement until G3/G4/G5 and independent settlement gates pass.
- Do not disable foreign keys, delete user data, change the European workflow, move the browser-local API key to the server, or use external scraped odds as coupon pricing.
- Confirmed Stage 3 overall progress remains 94%; do not increase until the real provider-history write succeeds and the subsequent validation gates pass.
