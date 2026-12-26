# MONEYBALL — Global worldwide scope and rollout plan

**Date:** 2026-12-22  
**Repository:** `damianwalus3-jpg/moneyball-global`  
**Base:** `main` at `cd4abef748481c45fd9df82fb537b6a406cedaee`  
**Branch:** `feat/global-worldwide-scope-plan-20261222`  
**Status:** architecture checkpoint; documentation-only; no production behavior changed.

## User-approved product scope

- Keep **EUROPA** and **GLOBAL** as two independent modes.
- Each mode has its own fixture scan, history/model evidence, bookmaker quote selection, predictions, coupon groups and settlement boundary.
- GLOBAL covers worldwide senior men's domestic leagues at tiers 1 and 2, plus selected major domestic cups and explicitly approved senior continental club competitions.
- Exclude women's, youth, U-team, reserve/B-team, development, friendly and national-team competitions.
- A competition's eligibility must be based on verified provider metadata and an auditable scope catalogue/rule. Do not infer a league tier from country alone or from a vague competition-name substring.
- A missing source record, missing odds, incomplete history or unsupported market must be shown as a coverage gap, not silently discarded and never fabricated.

## Current implementation facts

- The existing Global Beta is an optional/manual analysis-only mode. It is not coupon eligible, does not import bookmaker odds and is excluded from European settlement.
- The existing browser API-Football transport already has a `global` fixture scope and an opt-in team-history request path. It uses a local browser API key; never copy that key to the Worker, D1, logs, GitHub or chat.
- The server currently derives `globalAnalysisOnly` directly from `scanScope === "global"`. This is a hard safety boundary. Do not simply remove this boolean or route Global Beta predictions into the existing Europe coupon generator.
- The current global eligibility helper is broader than the newly approved product scope: it accepts provider-classified domestic League/Cup competitions worldwide. It must be narrowed/augmented with a verified tier-1/tier-2 and selected-cup catalogue before production GLOBAL coupons can be enabled.
- The Europe scan, Europe automatic coupon generation, Europe odds cursor, Europe model namespace and Europe result settlement must remain unchanged.
- PR #467 is merged to main as `cd4abef748481c45fd9df82fb537b6a406cedaee`. It changes coupon reservation to exact market+selection, allowing a different independently validated market on the same fixture in another coupon group while retaining exact duplicate protection.
- Post-merge status for that commit showed Vercel rate-limited deployment. This is not proof of a failed TypeScript build; Cloudflare production deployment must be verified separately. Do not claim production deployment from the GitHub merge alone.

## Required rollout — ordered gates

### G0 — Preserve and baseline
1. Record the current main SHA and verify the current Stage 3 checkpoint.
2. Keep Europe as the default mode and retain all existing thresholds.
3. Add regression tests proving Global records cannot enter Europe coupon generation or Europe settlement.
4. No schema migration or production switch in this gate.

### G1 — Competition catalogue and fixture discovery
1. Build a versioned GLOBAL competition catalogue from API-Football `/leagues` metadata and current season records.
2. Include only explicitly validated tier-1/tier-2 domestic leagues. The API coverage endpoint reports competition availability, but its coverage flags are not a guarantee of data on every fixture.
3. Add a reviewed list of major domestic cups and the existing explicit continental senior club competitions.
4. Record accepted/rejected competition counts, country, competition ID/name/type, season, tier evidence and rejection reason.
5. Reject unknown tier/cup status by default; keep an auditable review queue rather than guessing.
6. Verify fixture pagination and day/timezone boundaries; deduplicate by provider fixture ID and canonical fixture identity.

### G2 — Historical evidence
1. Use only finished, independently verified results dated before kickoff.
2. Keep source, country, competition, gender and team identity attached to each history row.
3. For domestic league form, do not mix countries or competitions without an explicit, tested cross-competition policy.
4. Use bounded, resumable history backfill with request-budget reservation and cooldown handling.
5. Show history depth per side (last 5/10/20 where available), sample size, recency and missing-data reasons.
6. Validate chronological leakage prevention with tests and backtests.

### G3 — GLOBAL model validation
1. Start with the existing Poisson engine only after validating that its input history is scope-compatible.
2. Compare model output against a transparent baseline and market-implied probabilities where genuine odds exist.
3. Report Brier score, log loss, calibration and sample size by competition/country.
4. Do not label the data-coverage heuristic as confidence.
5. Do not activate coupon eligibility until a reproducible out-of-sample validation gate passes.

### G4 — GLOBAL odds ingestion
1. Reuse API-Football odds only where the provider actually returns a named bookmaker, mapped market/selection, pre-match phase, unsuspended price and valid timestamps.
2. Check the competition-season `coverage.odds` flag as a planning hint, but verify actual fixture quotes. A true flag does not guarantee quote availability.
3. Respect the provider's 10-results-per-page odds pagination and 7-day retained odds history; persist continuation cursors and never call a partial page set complete.
4. Keep GLOBAL odds cursors, snapshots, diagnostics and idempotency keys isolated from EUROPA.
5. Preserve immutable quote audit records and require fresh confirmed prices before any coupon decision.

### G5 — Independent GLOBAL coupon generator
1. Create a separate GLOBAL prediction/coupon namespace and server-side eligibility gate.
2. Add independent GLOBAL MAIN/MEGA/JACKPOT groups only after G1–G4 pass.
3. Preserve existing probability, EV, price freshness, market mapping, duplicate and stake controls. Any future threshold change requires a separate explicit decision.
4. A missing odds quote means no eligible coupon leg; never substitute an estimated or stale price.
5. Allow partial coupon packages when only some complete, valid groups can be formed; record why each other group was skipped.
6. Prove with tests that GLOBAL picks cannot contaminate EUROPA groups and vice versa.

### G6 — Settlement, UI and production rollout
1. Give GLOBAL its own result-settlement scope and independent-source confirmation; never settle GLOBAL through Europe-only rules.
2. Display EUROPA and GLOBAL separately, including discovered/analyzed/excluded fixtures, history depth, model coverage, odds coverage, bookmaker and exact quoted price.
3. Deploy to Cloudflare and verify the actual Worker version and authenticated Android smoke test.
4. Enable GLOBAL coupon generation only after all gates pass. Until then, Global Beta remains analysis-only.
5. Keep rollback straightforward: disable GLOBAL coupon eligibility without affecting EUROPA.

## Provider documentation reviewed

- API-Football v3 documentation: https://www.api-football.com/documentation-v3
- API-Football competition coverage: https://www.api-football.com/coverage
- API-SPORTS guide to league-season data workflows: https://www.api-football.com/news/post/how-to-get-all-data-from-a-league-with-api-football
- API-SPORTS beginner guide, including pagination and odds retention: https://www.api-football.com/news/post/how-to-get-started-with-api-football-the-complete-beginners-guide

Important provider constraints confirmed in the documentation:
- Competition coverage varies by season and fixture; a `true` coverage flag does not guarantee all requested data exists.
- Pre-match odds are paginated at 10 results per page and the API retains seven days of odds history.
- Provider predictions are not bookmaker odds and must not be presented as such.
- API keys belong on a protected server or remain in the current local-browser-only design; never expose them in public source or logs.

## Acceptance criteria before calling GLOBAL coupon-ready

- 100% of scanned fixtures are accounted for as accepted, rejected with a reason, or unresolved provider/catalogue records.
- Every accepted competition has auditable tier/cup evidence.
- Every model forecast uses only eligible pre-kickoff history and reports sample size.
- Every coupon leg has an actual fresh provider quote and server-validated market/selection/EV.
- Europe regression suite remains green and Europe production smoke test is unchanged.
- GLOBAL end-to-end tests cover history, quote ingestion, independent coupon generation, duplicates, partial packages, settlement and rollback.
- Cloudflare deployment and authenticated Android verification are explicitly confirmed.

**No claim of GLOBAL betting readiness is made by this checkpoint.**


## Implementation checkpoint — first GLOBAL scope gate (2026-12-22)

- PR #470 is open as a draft: https://github.com/damianwalus3-jpg/moneyball-global/pull/470
- Branch: `feat/global-tier1-tier2-cup-scope-20261222`
- Latest head at this checkpoint: `8c468677a212907a8e5188a804a346735f518851`
- The new `isEligibleApiFootballGlobalTargetCompetition` gate is separate from the legacy broad Global Beta classifier. The browser fixture scanner, server fixture normalization, D1 fixture merge and GLOBAL owner-history eligibility use the new gate.
- Europe keeps the existing Europe-specific top-two classifier. Non-European domestic leagues require explicit reviewed top-two competition labels; ambiguous generic `Liga 1`/`Liga 2` labels fail closed. Selected major domestic cups and the existing explicit senior continental club list are separately handled.
- Added Deno positive/negative scope tests (43 accepted and 25 rejected cases) and a Vitest fixture-discovery test for MLS, USL Championship, USL League One, US Open Cup and an unknown cup.
- Expanded the non-European tier catalogue with additional explicitly named South American, African, Asian and Oceania tier-1/tier-2 labels. Expanded the major domestic cup catalogue with selected cups such as Chatham Cup, Thai FA Cup, Indian Super Cup and Nigeria FA Cup; removed Copa Peru and discontinued Copa MX from the major-cup allowlist.
- During review, corrected two issues before presenting the PR for validation: regex word-boundary escaping and overly broad generic league-one/league-two matching. Tests now include European tier-two examples and ambiguous generic league-name exclusions.
- Current comparison to main: 12 commits ahead, 0 behind, 7 files changed. EUROPA fixture/coupon/settlement code is not intentionally changed; the shared scope helper is used by both scan scopes but routes Europe through the unchanged Europe classifier.
- Validation is **not yet complete**. No GitHub Actions workflow run is present for the latest head. The only commit status is a Vercel failure stating deployment is rate-limited for 24 hours; this is not a TypeScript/test result. A local clone/test attempt could not reach GitHub from the available runtime. Do not mark the PR green, merge it or claim production deployment from this evidence.
- No API-Football key, provider request, production database mutation, coupon, result, stake, return or bankroll entry was used or changed.

### Next required work
1. Run the complete Vitest, TypeScript, Deno shared-scope tests and production Worker build in a working cloud runner that does not depend on the exhausted GitHub Actions quota or rate-limited Vercel deployment.
2. Fix all failures and verify Europe regression tests before merging PR #470.
3. Replace/extend name heuristics with a versioned, auditable provider league-ID catalogue after collecting real `/leagues` metadata. Unknown competitions must remain excluded and counted for review.
4. Proceed to G2 verified GLOBAL history, G3 chronological model validation, G4 actual GLOBAL odds snapshots, G5 independent coupon generator and G6 independent settlement/deployment.
5. Keep GLOBAL coupon eligibility disabled until G1–G6 acceptance criteria pass. EUROPA remains unchanged and independent.


## Merge checkpoint — G1 scope gate (2026-12-22)

- PR #470 merged by squash into `main`: `6dfa974ec6ba110fff8a20647e9983e7aab240a8`.
- Exact PR-head CI #3397 on `7971d3979fc47640a316c18be52bc4fb8ab010eb`: SUCCESS — 91/91 Vitest files and 1080/1080 tests; Deno scope tests, Supabase Edge Function type-check, TypeScript, app build, Cron bundle check and Wrangler bindings dry-run all passed.
- Post-merge main CI #3398 and Cloudflare deploy #1679 have been created and were queued at the time of this checkpoint. Their final results and the live Worker version must be added after completion.
- The Vercel status remains separately rate-limited; it is not used as evidence of Cloudflare Worker build or deployment.
- G1 scope gate is code-merged and PR-head CI-verified. Production deployment/runtime verification is still pending.
- GLOBAL remains analysis-only. No bookmaker odds, GLOBAL coupons or GLOBAL settlement were enabled by this change. EUROPA behavior remains unchanged.


## Production release verification — 2026-12-22 10:38 UTC

- Post-merge main CI #3398: SUCCESS. Full tests, Supabase Edge Function checks, TypeScript, build, Cron bundle verification and Wrangler bindings dry-run all passed.
- Cloudflare deploy workflow #1679 / run `51035946447`: SUCCESS.
- Deployed Worker URL: https://moneyball-global.damianwalus3.workers.dev
- Deployed Worker version: `3bb95876-0f46-41c8-9005-42bc79e3c6df`
- The deployment workflow's read-only production health and migration checks passed: `main`, `predictions_a`, `predictions_b` and `odds` each ready at 17/17 migrations, no missing tables.
- The production health check still reports `production_cutover=false`; this release does not change the existing verified-import/parallel-cutover boundary.
- The existing scheduled result sync remained a separate partial operational result (provider pagination/cooldown and source coverage); no result, coupon, stake, return or bankroll was manually changed by this release.
- G1 worldwide competition-scope gate is now code-merged, fully CI-verified and deployed. This does **not** mean GLOBAL odds, independent GLOBAL coupon generation, or GLOBAL settlement are ready. GLOBAL is still analysis-only until G2–G6 are implemented and independently validated.
- No authenticated Android scan was performed by this deployment workflow. The first signed-in device scan remains required to validate the user-visible fixture catalogue and ensure EUROPA still operates as before.


## G2 — exact competition history isolation (2026-12-22)

- PR #471 merged to main as `ab5ece470f4413d80a63f14ae7a43717c300f707`.
- The team-form summarizer now accepts an optional target competition. When GLOBAL analysis is used, each side's history must match both the exact normalized country and exact normalized competition; Europe calls retain their previous policy.
- GLOBAL prediction audit metadata now records `history_scope_policy=SAME_COUNTRY_AND_EXACT_COMPETITION`.
- Regression test proves MLS form excludes same-country US Open Cup and USL Championship matches, as well as a similarly named fixture from Canada.
- Exact PR-head CI #3401: SUCCESS — 91/91 Vitest files and 1081/1081 tests; Deno scope tests, Supabase Edge Function type-check, TypeScript, build, Cron bundle check and Wrangler bindings dry-run all passed.
- Post-merge main CI #3403: SUCCESS.
- Post-merge Cloudflare deploy #1681: SUCCESS. Worker URL: https://moneyball-global.damianwalus3.workers.dev. Worker version: `2d7b7de8-410f-4178-be89-631f329fdde4`.
- Production read-only health/migration verification passed for all four D1 databases: main, predictions_a, predictions_b and odds each ready at 17/17 migrations, no missing tables.
- This is a conservative evidence rule. It can reduce the number of available history rows and therefore reduce forecasts, especially for cup fixtures. Missing evidence remains missing; do not broaden across competitions just to increase coupon volume.
- G2 does not enable bookmaker odds, coupon generation, or settlement. Global Beta remains analysis-only, and EUROPA behavior remains unchanged.

## Current global rollout gate status

- G0 Preserve/baseline: complete.
- G1 Competition scope gate: code-merged, PR-head CI-verified and deployed.
- G2 History isolation: code-merged, PR-head and post-merge CI-verified, deployed.
- G3 Chronological GLOBAL model benchmark/calibration: not complete.
- G4 GLOBAL odds ingestion and immutable snapshots: not complete.
- G5 Independent GLOBAL coupon generator and separate MAIN/MEGA/JACKPOT groups: not complete.
- G6 Independent GLOBAL settlement, Android E2E and final production enablement: not complete.

**Important:** The current production application still exposes Global Beta as analysis-only. Do not describe the selected EUROPA/GLOBAL independent-coupon product as fully delivered until G3–G6 pass. The last confirmed Stage 3 canonical progress remains 94.0%; no percentage increase is claimed from the G1/G2 global work alone.


## G1/G2 + history-depth release update — 2026-12-22 10:52 UTC

- PR #468 merged as `c6eb04bb45d6cadd2c132e7558d71245ab7c262e`; exact PR CI #3406 and post-merge CI #3407 both succeeded with 91/91 Vitest files and 1081/1081 tests. TypeScript, app/Worker build, Deno shared-scope tests, Edge type-check, Cron validation and Wrangler dry-run all passed.
- GLOBAL history supplement now requests `last=20` per team (still maximum 10 requests per manual scan, known-quota-only, 220 ms pacing, isolated 12-hour cache, 2024 lower bound). Europe remains at `last=10`, explicitly regression-tested.
- Cloudflare deploy #1683 succeeded. Worker version: `af185b61-0511-4c41-9488-451fe8b14dc2`. Production read-only verification passed: all four D1 databases at 17/17 migrations, no missing tables; `production_cutover=false`.
- G1 competition scope, G2 exact country+competition history isolation, and bounded history-depth supplement are merged/deployed. Missing history remains a coverage gap; no cross-competition or cross-country borrowing.
- G3 chronological GLOBAL model benchmark/calibration, G4 GLOBAL bookmaker odds ingestion, G5 independent GLOBAL coupons and G6 GLOBAL settlement/device rollout remain incomplete. GLOBAL stays analysis-only.
- Provider operations remain constrained: the latest health snapshot showed API-Football RATE_LIMIT cooldown and TheSportsDB HTTP 429; no quota was increased and no retries were forced.


## G4 implementation and merge checkpoint — 2026-12-22 11:04 UTC

- PR #474 merged to `main` by squash. Merge commit: `78b0b02c388749637f548381d71b6c0bf54b0a8d`. PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/474
- Implementation branch: `feat/global-odds-ingestion-g4-20261222`.
- GLOBAL now uses the same API-Football `/odds?date=...&timezone=Europe/Brussels&page=N` all-bookmaker pagination path as EUROPA, including the existing provider quota validation, page-count consistency checks, quote compaction, bookmaker catalogue, coverage diagnostics and fixture-scoped odds probes.
- GLOBAL has its own local continuation key `moneyball.apiFootball.globalOddsCursor.v1`. EUROPA retains `moneyball.apiFootball.oddsCursor.v1`. Snapshot, restore, pending-state and D1 reconciliation are scope-aware. Changing the locally saved API key clears both cursors.
- GLOBAL provider quotes now pass through the same strict authenticated D1 odds importer and are loaded into the analysis quote map. The server still tags GLOBAL predictions as `D1_VERIFIED_HISTORY_POISSON_GLOBAL_BETA`; no GLOBAL coupon eligibility, coupon generator, settlement, bankroll or result-finalization path was enabled.
- Scan cooldown lookup/insertion is now keyed by the scan source, so a partial EUROPA odds run is not used as the GLOBAL continuation record and vice versa. The browser scan lock and cursor rollback/reconciliation also use the selected scope.
- Added browser tests for GLOBAL all-bookmaker odds pagination, independent cursor storage/reconciliation, and updated history/quota behavior.
- Exact PR-head CI for `55097aedf578872b77c03f824c9a6d62dd198b15`, run `51040927328`: **SUCCESS**. Vitest: **91/91 files, 1082/1082 tests PASS**; Deno geographic/scope tests PASS; Supabase Edge Function type-check PASS; TypeScript PASS; app build PASS; Cron handler validation PASS; Wrangler bindings dry-run PASS; Node 26 egress relay/OCI installer checks PASS.
- Cloudflare PR preview deployment for the final PR head: **Deployed**. Preview URL: https://d1607b3e-moneyball-global.damianwalus3.workers.dev. Preview deployment ID: `d1607b3e-0e91-488c-b901-7509313f48a8`.
- Vercel remains rate-limited by the Free deployment cap (100 deployments per 24 hours). This does not invalidate the passing CI or Cloudflare preview, but a Vercel deployment is not confirmed.
- The production and preview URLs returned `login_required` to an unauthenticated external fetch. No authenticated Android smoke test or live API-Football odds scan was performed. Therefore do not claim that production odds are already visible to the user or that the production Worker is deployed at the merged version until the authenticated production health/version check and one controlled device scan confirm it.
- No production scan, D1 migration, coupon, result, stake, payout or bankroll write was performed by this PR.

### G4 status after PR #474

- G4 browser-side odds transport, isolated continuation and D1 import integration: **implemented, merged and CI/Cloudflare-preview validated**.
- G4 production Worker version, authenticated Android scan, real fixture/bookmaker quote coverage, immutable quote audit verification and EUROPA regression smoke test: **pending production verification**.
- G5 independent GLOBAL coupon generator: **not started / not enabled**.
- G6 independent GLOBAL settlement, Android E2E and final production enablement: **not complete**.
- GLOBAL remains strictly analysis-only. EUROPA coupon generation and settlement remain the existing production path.
- Do not increase the canonical Stage 3 project percentage based only on this G4 merge; preserve the last confirmed Stage 3 percentage of **94.0%** until its own acceptance criteria are independently verified.

## G3 benchmark infrastructure and first production read-only result — 2026-12-22 11:25 UTC

- PR #476 adds a read-only production D1 extraction and a chronological 60/20/20 GLOBAL Poisson 730-day benchmark against a transparent same-country/exact-competition 1X2 base-rate baseline.
- The report includes accuracy, multiclass Brier, log loss, top-label ECE, calibration bins and country/competition sample breakdowns. Each target uses only same-country, exact-competition results with kickoff strictly earlier than the target.
- GitHub Actions benchmark run #51045116534 completed successfully and uploaded the report artifact.
- Observed gate result: **BLOCKED_INSUFFICIENT_GLOBAL_HISTORY** — 0 unique verified API-Football GLOBAL history fixtures found; 60 are required before evaluation can begin. This is not a model pass and does not justify coupon activation.
- The zero count means the production D1 currently has no eligible rows under the explicit `API-Football-Global-History` result-source filter. Do not broaden to European or unrelated sources to manufacture a sample.
- The user must run at least one authenticated GLOBAL scan with the existing API key kept locally in the Android browser so the bounded G2 history supplement can populate exact-scope verified results. Then rerun the read-only benchmark; continue history collection until validation and holdout each contain at least 30 evaluated forecasts.
- Market-implied comparison is reported as unavailable in this first result export because no historical pre-kickoff bookmaker snapshots were joined. A separate exact-fixture/market odds-D1 read-only comparison remains required wherever genuine snapshots exist.
- PR #475 stages G5 independent GLOBAL coupon generation, but it is draft and now fails closed behind `GLOBAL_COUPON_GENERATION_ENABLED=false`. The server rejects GLOBAL coupon writes until G3 passes and G4 production odds verification is confirmed.
- G4 implementation is merged and CI/Cloudflare-preview validated; production Worker version, authenticated Android odds scan, real quote coverage and immutable quote audit remain unverified.
- G6 independent GLOBAL result settlement, Android E2E and final production enablement remain incomplete. EUROPA is unchanged.

## G4 production deployment confirmation — 2026-12-22 11:07 UTC

- Main commit `354f3e083e62a7e07a6ef0ce7d69006e3a7dc851` was deployed by Cloudflare workflow #51041387414: **SUCCESS**.
- Production Worker: `https://moneyball-global.damianwalus3.workers.dev`.
- Deployed Worker version: `b4eabe42-970f-45b4-98de-af7765d7ec18`.
- Deployment applied additive migrations to all four production D1 databases, completed Deno geographic-scope tests, Edge type-check, full tests, TypeScript, Worker build, Cron validation, read-only archive SQL smoke tests and four-database 17/17 migration verification: all PASS.
- This closes the code deployment part of G4. The authenticated Android GLOBAL scan, real upcoming GLOBAL fixture/bookmaker quote coverage, exact quote freshness/identity audit and EUROPA regression smoke remain unverified.
- G3 remains blocked by zero verified GLOBAL history rows in the first read-only production benchmark. Keep G5 coupon creation disabled and G6 settlement unenabled.

### Source-isolation diagnostic — 2026-12-22 11:30 UTC

- Read-only aggregate diagnostics found **4,571** verified men's results under `match_source=API-Football-History` / `result_source=API-Football`, but **zero** rows under the distinct `API-Football-Global-History` source.
- Those 4,571 records belong to the existing Europe history namespace and are intentionally excluded from G3. Reusing them would violate the G1/G2 scope boundary and create false GLOBAL sample size.
- Other verified rows include FootyNomad/OpenMatchday and mixed-source records; they are not silently promoted into the GLOBAL API-Football history sample.
- The next data action is a real GLOBAL scan with the existing API key in the authenticated Android browser. The scan must complete its bounded history supplement and odds pagination. Then rerun G3 and verify that GLOBAL-only results appear under the correct source.

### G3 exact-head rerun with retained odds snapshot comparison — 2026-12-22 11:31 UTC

- Latest benchmark run #51046446110: **SUCCESS** (read-only extraction, report and source diagnostics uploaded).
- Result remains **BLOCKED_INSUFFICIENT_GLOBAL_HISTORY**: 0 eligible GLOBAL history fixtures; minimum 60.
- The odds-D1 query returned 10,212 provider quote rows retained in the last seven days, but **0** complete, fresh, same-provider/bookmaker prematch 1X2 triplets could be matched to eligible GLOBAL target fixtures. This is expected while the GLOBAL result-history namespace is empty; it is not evidence that odds ingestion is broken.
- Latest exact-head Moneyball CI #51046459320: **SUCCESS**.
- PR #476 now contains the benchmark and anonymized diagnostics; no production runtime code is changed.
