# GLOBAL G3 — source-scope and D1 archive-load hardening — 2026-12-27

## Baseline checked before this branch

- Production owner G3 audit on 2026-12-27: 1,757 eligible GLOBAL targets; 120 valid quote rows / 20 complete bookmaker triplets attached to only 2 fixtures; validation 0, untouched holdout 2. G3 remains blocked.
- G4 remains independently PASS on its latest production audit; this does not prove candidate-level EV or historical validation.
- G6 remains blocked because there is no completed official GLOBAL coupon lifecycle with dual-source result verification and exactly-once wallet settlement.
- Existing API-Football Pro history importer covers only the rolling recent seven-day odds window and remains subject to the shared rate-limit circuit breaker.
- The free OddsPapi discovery quota remains exhausted until 2027-01-01 UTC. No quota bypass or repeat manual call is permitted.

## Source decision

The public Odds-API.io historical closing sample exposed to this integration contains only England Premier League fixtures. England is geographic Europe and therefore outside the approved GLOBAL scope. The importer was not a valid source of non-European GLOBAL evidence.

The scheduled importer and client action are removed. A read-only legacy status route remains so prior progress is not silently discarded; initialize/step now fail closed with `ODDSAPIIO_G3_SOURCE_OUTSIDE_GLOBAL_SCOPE` before any database read/write. The GLOBAL screen explains why the source is disabled.

No replacement source has yet been confirmed as both free at the required scale and licensed for unattended application ingestion with exact non-European fixture identity and a verified pre-kickoff quote time. TotalCorner remains a possible owner-directed feasibility trial: its official API documents timestamped worldwide odds history, but its free trial is only 30 requests for 24 hours and its terms limit ordinary account use to personal, non-commercial use. It was not integrated, no key was provisioned, and no purchase or terms exception was assumed.

## Code changes in this branch

1. Removed Odds-API.io from the GLOBAL scheduled historical import path.
2. Replaced its import endpoint with read-only legacy status plus fail-closed rejection of initialize/step. Added tests proving the rejected actions do not even read D1.
3. Removed the misleading GLOBAL UI import action/card and replaced it with a clear scope explanation. The UI continues to show API-Football Pro as a recent seven-day supplement.
4. Added `selectGlobalOwnerArchiveHistoryTargets`: shared results archive reads are now limited to eligible fixtures where at least one side has fewer than 17 prior owner-verified matches, preserving the model's full historical window in the same country and exact competition. Team-name normalization is used only to avoid unnecessary reads; the downstream D1 history query continues to enforce its own exact competition/country and kickoff cutoffs.
5. Added regression tests for full 17-match model-window selection and country/competition isolation.
6. G3 diagnostic now falls back to owner-verified history when the optional shared archive read specifically hits `D1_RESOURCE_LIMIT`. It reports `OWNER_HISTORY_ONLY_D1_RESOURCE_LIMIT`; it does not fabricate data, add shared rows, change samples, or turn a blocked G3 into PASS.

## Guardrails unchanged

- G3: at least 30 distinct validation and 30 distinct untouched-holdout fixtures with exact fixture linkage and complete, source-timestamped pre-kickoff 1X2 triplets.
- G4: candidate-specific confirmed price and EV at least +3%.
- G6: genuine official GLOBAL coupon, dual-source verified result and exactly-once virtual wallet settlement.
- GLOBAL generator remains locked until G3, G4 and G6 independently pass.
- EUROPA market logic, coupon rules and statistics are not changed.
- No odds, matches, predictions, coupons, settlements or wallet transactions were fabricated/deleted.
- No provider quota was bypassed; no new API key or paid service was added.

## Validation and deployment evidence

- New tests cover the source-scope fail-closed route and full 17-match archive-target selection.
- PR #683 merged to main as `a682f13ec70310026a3718c3eade0fede63352ee`.
- Branch CI #52171962848: **SUCCESS**; unit tests, Edge Function types, D1 utilities, Node 26 relay validation, app TypeScript, build, Cron and Wrangler dry-run all passed.
- Cloudflare PR preview build: **SUCCESS**.
- Post-merge main CI #52172248540: **SUCCESS**.
- Main Cloudflare Workers build: **SUCCESS**; deploy workflow #52172248510: **SUCCESS**.
- Post-deploy checks: archive indexes, stored dual-source result replay, scheduled result index, EUROPA/GLOBAL pending queue indexes, G3 selective ODDS indexes, and all four D1 databases at 29/29 migrations — **SUCCESS**.
- Production health read reports `ok=true`, `schema_ready=true` and 29/29 migrations on all four databases. `production_cutover=false` remains a separate data-cutover flag.
- Fresh post-merge owner G3 diagnostic #52172248500 remains `BLOCKED_MARKET_COMPARISON_UNAVAILABLE`: 1,757 targets, 120 valid quote rows / 20 complete triplets on two matches, validation 0, untouched holdout 2. No provider requests were made by the diagnostic.
- Fresh post-merge G4 audit #52172248542 is **PASS**: 1,326 fresh quote rows, 8 future GLOBAL fixtures, 65 bookmakers, 442 complete 1X2 triplets. This does not constitute a profitability result.
- G6 is still blocked because no official GLOBAL coupon lifecycle exists.
- No project-wide completion percentage is claimed. No quote, coupon, settlement or wallet row was fabricated.

## Remaining source and production limits

- OddsPapi's free discovery quota remains deferred until `2027-01-01T00:00:00Z`; scheduled continuation only, no bypass.
- API-Football Pro history is a rolling seven-day supplement and remains subject to its shared rate-limit circuit breaker.
- No verified free and rights-cleared archive currently supplies the required 30 validation + 30 untouched-holdout non-European bookmaker triplets with true pre-kickoff timestamps.
- TotalCorner is technically promising but the trial/usage terms and 30-request cap do not prove the required coverage; no account or paid access was created.
- The GLOBAL coupon generator remains locked until G3, G4 and G6 independently pass.
