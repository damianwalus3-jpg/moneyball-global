# MONEYBALL GLOBAL — production audit checkpoint (2026-12-23)

## Repository and deployed baseline

- Repository: damianwalus3-jpg/moneyball-global
- Production branch: main
- Main merge commit: 219400f2f706a337588fbad47fa13cc7ee65384b (PR #511)
- Cloudflare Worker: https://moneyball-global.damianwalus3.workers.dev
- Worker version after PR #511 rollout: aa863228-3440-4918-85c8-069b2614356a
- Main CI run 51384452505: SUCCESS.
- Production deploy run 51384452471: SUCCESS. It applied additive migrations to all four D1 databases, ran scope/type/tests/build checks, deployed Worker, ran read-only SQL smoke tests and verified production D1 schema.
- Live /api/d1/health: ok=true, schema_ready=true, auth_crypto_ready=true; main, predictions_a, predictions_b and odds D1 databases each ready at 17/17 migrations, no missing tables.
- API-Football key is configured server-side. The user's separate browser key remains local to the authenticated phone browser and must never be copied into chat or logs.

## PR #511 — independent result handling

PR #511 is merged and deployed. It adds separate EUROPA and GLOBAL due-match queues and separate oldest-coupon priority queues. If a canonical fixture belongs to both scopes, the verified match score is fetched/confirmed once, while prediction and coupon reconciliation is filtered independently by scope. Ready-coupon repair runs once for EUROPA and once for GLOBAL. GLOBAL result counts/out-of-scope counts are reported independently.

Additional scope hardening:
- Unknown or synthetic country names fail closed in the GLOBAL domestic competition allowlist.
- Bosnia-Herzegovina aliases used by OpenFootball archive labels are normalized without widening league competition scope.
- Coupon lookup continues to use the canonical fixture ID and prediction ID, with the parent coupon's GLOBAL marker controlling scope.
- No result source was weakened; public archive rows are never owner-verified settlement results.

## PR #512 — follow-up regression fix (merged and deployed)

Branch: fix/global-shared-result-scope-rejected-filter-20261223

PR #512: https://github.com/damianwalus3-jpg/moneyball-global/pull/512
- Merged commit: fa4569cec59c565ccac680bab130d3cd2b67e0a0.
- Exact-head PR CI run 51385769455: SUCCESS (tests, type-check, build, Wrangler binding dry-run).
- Post-merge main CI run 51386169652: SUCCESS.
- Post-merge Cloudflare deploy run 51386169570: SUCCESS.
- Deployed Worker version: f094d0a0-c116-498f-ba50-b132bb6b46e8.
- Live health after deployment: ok=true, schema_ready=true, auth_crypto_ready=true; all four D1 databases ready 17/17 with no missing tables.

The first combined both result path applied EUROPA's rejected-prediction rule to GLOBAL analysis predictions on a shared fixture. The follow-up introduces a scope-aware helper:
- EUROPA rejected diagnostics remain excluded from automatic settlement.
- GLOBAL analysis predictions are still evaluated as model observations.
- A shared fixture result does not mix coupon namespaces.
- Unit regression tests cover EUROPA, GLOBAL, and both-scope paths.

The PR also corrects the /mecze GLOBAL help copy: the current browser scan uses an independent GLOBAL odds pagination cursor and fetches API-Football all-bookmaker odds when the local browser key is present. The optional history checkbox adds team-history lookups; it does not disable the separate odds fetch. It does not call API-Football /predictions and does not itself create coupons.

## Public archive progress and G3 interpretation

Latest public archive G3 research workflow:
- Run 51383832718: SUCCESS.
- Archive targets: 13,590 chronological fixtures.
- Split: development 8,154 targets; validation 2,718; untouched holdout 2,718.
- Evaluated forecast samples were smaller where the model did not have sufficient prior history:
  - development: model/baseline sample 5,693 each; model accuracy 47.46%, Brier 0.623875, log loss 1.038889; baseline accuracy 42.81%, Brier 0.654685, log loss 1.081115.
  - validation: model/baseline sample 2,484 each; model accuracy 49.44%, Brier 0.613172, log loss 1.022612; baseline accuracy 46.14%, Brier 0.638197, log loss 1.056923.
  - untouched holdout: model/baseline sample 2,677 each; model accuracy 51.66%, Brier 0.599716, log loss 1.002954; baseline accuracy 46.73%, Brier 0.632139, log loss 1.047646.
- The report's gate is explicitly PUBLIC_ARCHIVE_MODEL_VALIDATION_PASS_ONLY. OpenFootball results are public research observations, not API-Football owner-verified results, and are not eligible to settle predictions/coupons.
- Historical prematch market comparison has sample 0 (NO_MATCHED_HISTORICAL_PREMATCH_SNAPSHOTS). No market-relative performance or profitability claim is made.
- Therefore this report is not, by itself, the full production G3 promotion gate. The source-aware owner-verified GLOBAL history benchmark still requires a genuine authenticated GLOBAL scan and a sufficient API-Football Global History sample.

## GLOBAL history archive health

Live production health at the audit:
- Dataset: openfootball_global_archive_v4
- Expected files: 140.
- Completed league seasons: 113; running 0; failed 0.
- Imported fixtures/results: 22,922 / 22,922.
- Last processed path: ukraine/2024-25_ua1.txt.
- Archive import remains active. OpenFootball data remains research-only and cannot settle user predictions or coupons.

## G4 — dedicated production odds audit

Read-only G4 audit workflow:
- Run 51383832277: SUCCESS as an audit execution; the data gate inside the report is BLOCKED.
- It queried the dedicated production moneyball-provider-odds-db (ODDS binding), joined to canonical matches rows, over the previous seven days.
- Raw joined quote rows: 2,206.
- GLOBAL-scope quote rows in the sample: 1,032.
- Today's eligible scheduled GLOBAL senior men's fixtures: 6.
- Fresh valid quote rows for today's GLOBAL fixtures: 0.
- Fresh GLOBAL fixtures/bookmakers/provider fixture IDs: 0 / 0 / 0.
- Complete fresh 1X2 triplets: 0.
- Gate: BLOCKED_NO_FRESH_GLOBAL_PREMATCH_QUOTES.
- Rejection breakdown for the 535 relevant stale rows: capture timestamp stale 535; provider poll timestamp stale 535; price timestamp stale 535. These are overlapping checks on the same rows, not 1,605 distinct rejections. Missing provider/bookmaker, unsupported mapping, non-prematch phase, suspension, invalid odds, missing timestamps and future timestamps were all 0 in that sample.
- The remaining 1,671 query rows were not today's eligible GLOBAL fixtures.
- The G4 audit is a point-in-time operational check. A successful CI job means the SQL read and audit ran correctly; it does not mean the quote data gate passed.

## Production results-sync health

At the live health snapshot:
- Automatic result sync status: partial.
- Due matches: 200; provider dates requested: 4; verified results saved/replayed: 161.
- Predictions settled: 0; coupons settled: 0.
- API-Football results requests were skipped by the shared cooldown until 2026-12-23T19:00:46.000Z (20:00:46 Brussels time), following a RATE_LIMIT response.
- ESPN mapping diagnostics still report Albania Superliga/1st Division and Malta FA Trophy as unmapped.
- TheSportsDB remains paused because the shared free key repeatedly returned HTTP 429. Do not retry around the cooldown, change credentials, or bypass quota limits.

## 23 Dec 2026 — authenticated Android GLOBAL scan and coupon preflight repair (PR #514)

### Owner-submitted Android scan evidence (17:58 Europe/Brussels)

The authenticated user ran GLOBAL Beta from the Android browser with the local API-Football key showing as saved. The screenshots report:
- Scan status: completed; scope: GLOBAL.
- API-Football fixtures: 59 total; 19 prematch; 40 started/finished or otherwise omitted from prematch.
- Model markets: 98; forecasts created 0, updated 98.
- Fresh quote rows imported: 1,435; odds pagination 10/10; all-bookmaker import diagnostic `ODDS_IMPORTED`.
- Bulk provider fixtures: 90; canonical fixture matches: 47; accepted bookmakers: 10; mapped quotes: 1,435.
- Match-name fallback count same country/league: 0; scope mismatch: 0; time mismatch: 0. Individual fixture-odds probes: attempted 1, returned 0, empty 1. This isolated probe miss does not negate the complete bulk odds pagination.
- Team-history supplement: 0/98 calls; 98 pending; history_complete=false; local-browser account/limit metadata incomplete; the old client labelled this RATE_LIMIT. D1 shared GLOBAL history archive rows: 375 added; 116 used. The existing per-fixture model-history requirement remains 4 verified results per team and 55% coverage. 7 fixtures had model history; 12 did not.

These counts must not be conflated: 1,435 are imported quote rows, not 1,435 candidate selections with a fresh price. The decisive quantity is the fresh quote matched to the exact canonical fixture, market and selection used by each of the 98 model observations.

### PR #514 — fixes prepared on isolated branch

PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/514
Branch: `fix/global-coupon-preflight-and-odds-diagnostics-20261223`

Changes:
- The GLOBAL preflight no longer blocks a safe generator *attempt* solely because the optional browser history supplement is incomplete. Every individual GLOBAL candidate still must pass its saved same-country verified-history requirements and server-side eligibility checks. EUROPA history requirements remain unchanged.
- Scan output now exposes exact model-market fresh-quote coverage, model markets without a fresh quote, and the raw model-EV split around +3%. The page shows those separately from the total imported quote-row count.
- Missing API-Football daily quota/subscription metadata is now reported as an unverified provider status, not falsely as a confirmed RATE_LIMIT. RATE_LIMIT is retained only for an explicitly confirmed exhausted daily/minute quota; inactive subscription remains PLAN_ACCESS.
- Added regression tests for optional-history preflight and quota diagnostic classification.
- IMPORTANT: `GLOBAL_COUPON_GENERATION_ENABLED` is set to false on this branch and must remain false until owner-verified G3, live production G4 and verified settlement G6 pass independently. No coupon-write gate is weakened; model history, freshness, bookmaker, market mapping, probability and EV thresholds remain intact.

CI note at checkpoint edit time: an earlier PR head passed (1175-test run was initially all green before the quota-message correction), but the subsequent quota correction exposed one stale test expectation. That expectation was corrected from RATE_LIMIT to PROVIDER_ERROR; the newest CI run must pass before merge/deploy. Cloudflare preview build succeeded on the preceding PR head. Do not merge based on an older SHA's green checks.

### Next exact steps

1. Poll the newest Moneyball CI run for the *current PR head SHA*; require tests, TypeScript, app build, Cron verification, Wrangler dry run and Cloudflare Worker build to pass.
2. Merge PR #514 only against that exact green head SHA. Verify post-merge CI and production Cloudflare deployment; verify live health afterwards.
3. Re-run the dedicated read-only production G4 audit against the newly imported Android scan data. It must prove fresh provider rows for eligible, same-day prematch GLOBAL fixtures, canonical match IDs, recognized bookmakers and valid capture/poll/price timestamps. Total quote-row count alone is not G4.
4. Owner-verified GLOBAL G3 is still not passed: this Android scan got zero API-Football history calls; public OpenFootball/shared archive data are research-only and do not count as owner-verified settlement history. Wait for trustworthy owner history samples before source-aware G3 benchmark.
5. G6 still requires authenticated, verified GLOBAL prediction and coupon settlement end-to-end. Keep GLOBAL writes disabled until G3/G4/G6 pass. Do not manufacture test coupons in production.
6. After deploy, the user can run one new GLOBAL scan to see the corrected per-market quote / raw-EV diagnostics; no API key should be pasted into chat. Do not repeat scans to work around provider cooldowns or quota metadata issues.

## Post-merge verification — PR #514 production rollout (23 Dec 2026)

- PR #514 merged by squash as commit `1023f521552198827d9b16ec11ab325124e954f6`.
- Post-merge Moneyball CI run `51392595704`: SUCCESS on exact main SHA `1023f521...`.
- Cloudflare deployment run `51392595548`: SUCCESS on exact main SHA `1023f521...`.
- Current production Worker version: `8f5a50ee-5d8c-4bb1-b163-839ed2d9f052`.
- Live `/api/d1/health` returned `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; main, predictions_a, predictions_b and odds D1 databases each report `ready=true`, `17/17` migrations and no missing tables.
- The health endpoint's `release_marker` still reports the older `GLOBAL_HISTORY_SCOPE_FIX_2026-12-23_R4`; use the deployment log Worker version above as the authoritative latest release identifier.
- Production result sync at health-read time remained partial because the server-side API-Football key was paused by its shared cooldown until `2026-12-23T19:00:46Z` (20:00:46 Europe/Brussels). This is separate from the user's saved browser key; never circumvent the cooldown.
- The existing public archive import reported 119 league-seasons discovered, 114 complete, 5 failed, and 23,117 fixtures/results imported. These archive rows remain research-only, not owner verified GLOBAL history.

### PR #514 implementation now live

- GLOBAL optional browser-history failure no longer blocks the Global quote/coupon preflight by itself; each candidate still must independently meet its verified same-country history threshold.
- EUROPA history preflight behavior is unchanged.
- The GLOBAL scan summary now reports exact fresh quote matches for model market/selection, markets lacking such a quote, and the raw EV split at +3%, separate from total quote rows.
- API-Football quota metadata now falls back to the documented daily response headers if /status JSON request counters are missing. Unknown/missing quota metadata is reported as an unverified provider status, not as confirmed RATE_LIMIT. Only a verified exhausted daily/minute quota is RATE_LIMIT.
- GLOBAL writes are explicitly closed in production (`GLOBAL_COUPON_GENERATION_ENABLED=false`). No coupon generation or settlement gate was opened by this release.

### Acceptance gates after the Android scan

- User scan evidence (17:58 Europe/Brussels): 59 world fixtures; 19 prematch; 40 live/finished/omitted; 98 model markets; 98 forecasts updated; 1,435 fresh quote rows imported; odds pages 10/10; 47 canonical fixture matches; 10 bookmakers accepted.
- This is not yet a pass for G4: a dedicated read-only production audit of eligible same-day prematch quotes, canonical fixture linkage, bookmaker/market/selection mapping, capture/poll/price timestamps and freshness still has to run against these imported rows. A row count alone is not sufficient.
- G3 remains open: the browser history supplement in that scan made 0/98 requests and saved 0 browser history results; only 7 prematch fixtures had sufficient same-country history while 12 lacked enough history. Shared/public archive data do not substitute for owner-verified API-Football G3 evidence.
- G6 remains open: authenticated GLOBAL prediction-to-coupon and verified result settlement end-to-end has not passed.
- Keep GLOBAL coupon writes disabled until G3, G4 and G6 independently pass. Do not generate production test coupons or weaken probability/EV/freshness/history gates.

### Next work

1. Obtain the latest exact-market quote coverage diagnostics from a fresh post-deploy GLOBAL scan, only when the user's API-Football browser status and quota are actually confirmed; do not retry blindly or share the API key.
2. Run the existing workflow `.github/workflows/global-prematch-odds-g4-audit.yml` as a read-only audit, then inspect its artifact and fix any specific mapping/freshness issue shown.
3. Build sufficient owner-verified GLOBAL history and rerun source-aware G3.
4. Implement and verify G6 end-to-end; only then reconsider the Global write flag.

## Remaining acceptance gates

1. PR #512 is merged and deployed; exact-head CI, post-merge CI and Cloudflare production deploy all passed. Live health was re-read after deployment.
2. Run one fresh GLOBAL scan from the authenticated Android /mecze page with the already-saved local API-Football key. The browser scan has its own GLOBAL odds page cursor and quota-aware continuation. Do not paste the key or credentials into chat.
3. Inspect the returned GLOBAL scan report: provider page totals/completion, exact API fixture-ID matches, mapped quote count, named bookmakers, capture/poll/price timestamps, and fresh quote count. A scan that returns zero matched fresh quotes leaves G4 blocked.
4. Only after a real GLOBAL owner-verified history sample is saved, rerun the source-aware chronological G3 owner-history benchmark. Public OpenFootball archive rows do not count toward this threshold.
5. Keep GLOBAL_COUPON_GENERATION_ENABLED closed until G3 and G4 pass independently. Do not lower probability/EV, freshness, bookmaker, market or model gates; do not generate or settle coupons using public archive data.
6. Verify GLOBAL prediction settlement and GLOBAL coupon settlement end-to-end from the authenticated app once there are genuine eligible records. Verify EUROPA remains isolated and unchanged.

## State summary

- PR #511: merged, CI PASS, deployed, live health PASS.
- PR #512: merged, exact-head CI PASS, post-merge CI PASS, Cloudflare deploy PASS; Worker version f094d0a0-c116-498f-ba50-b132bb6b46e8; live health PASS.
- Public archive import: 113 completed seasons, 22,922 fixtures/results; still below the 140-file expected catalogue.
- Public archive G3 research report: SUCCESS; model better than transparent baseline in the reported aggregate blocks; not a production coupon gate.
- Owner-verified GLOBAL G3: not yet passed.
- G4 production live odds data gate: BLOCKED, zero fresh GLOBAL quotes across six eligible fixtures at audit time.
- PR #512: merged and deployed as fa4569cec59c565ccac680bab130d3cd2b67e0a0; fixes shared-scope rejected prediction handling, corrects GLOBAL scan help copy, and repairs GLOBAL odds cursor quota/resume UI.
- GLOBAL coupons/settlement rollout: remains disabled pending owner-verified G3, live odds G4 and authenticated end-to-end acceptance.

## Latest verified state — G4 PASS and final production deploy (23 Dec 2026)

This section supersedes earlier checkpoint statements saying G4 was blocked. Historical sections above preserve the chronological audit trail; use this newest section for current gate status.

### PR #515 documentation merge and production redeploy

- PR #515 merged as `12e7076792b4d2d18d0302c1e217881e828a54e6`; docs-only update to preserve PR #514 production verification.
- Post-merge Moneyball CI run `51393956331`: SUCCESS on exact main SHA `12e70767...`.
- The first docs-only deploy attempt had a transient network fetch failure while calling Cloudflare after two databases returned "No migrations to apply". Retry of only the deploy job passed; run `51393956475`, attempt 2, job `158796463300`: SUCCESS.
- All four D1 migration commands on the retry reported no migrations to apply; subsequent D1 health check passed on all four production databases.
- Latest production Worker version from retry deploy logs: `14da6ceb-cae8-4199-ab64-38e23d059469`.
- Health read after that deploy: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; main, predictions_a, predictions_b and odds each `ready=true`, 17/17 migrations, no missing tables.
- The release marker still returns the historical marker `GLOBAL_HISTORY_SCOPE_FIX_2026-12-23_R4`; use Worker version `14da6ceb...` as the deployment identity.

### Production G4 audit — PASS

Read-only workflow: `51394718969` (trigger commit `c104aaf25139fd36e63840c256438b816491f50f`).
Artifact: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51394718969/artifacts/17688223181
The workflow read from dedicated production `moneyball-provider-odds-db` (ODDS binding), via SELECT-only SQL and joined `provider_odds` to canonical `matches`. No production writes were performed.

Report generated `2026-12-23T17:29:38.572Z`; Brussels day `2026-12-23`.
- Raw joined rows: 3,106.
- GLOBAL rows in query: 1,932.
- Eligible same-day scheduled GLOBAL fixtures: 17.
- Fresh, valid quote rows today: 1,435.
- Fresh GLOBAL fixtures: 17/17.
- Fresh bookmakers: 10 — 1xBet, Bet365, BetVictor, Betano, Betfair, Dafabet, Marathonbet, Pinnacle, SBO, William Hill.
- Provider fixture IDs matched: 17.
- Complete 1X2 fixture/provider/bookmaker triplets: 133.
- Fixtures with a complete 1X2 triplet: 17/17.
- All rejection counts for missing provider/fixture/bookmaker, excluded provider, invalid odds/market/selection, prematch/suspension, missing/stale/future capture, poll and price timestamps were zero.
- 1,671 rows were correctly excluded as not GLOBAL or not today; this is a scope filter, not an odds-quality rejection.
- Quote freshness contract: max age 360 minutes, requires capture and provider-poll timestamps, valid non-future price timestamp (six-hour policy; OddsPapi uses its production-specific price timestamp rule), named bookmaker, supported market, prematch and unsuspended.
- Audit gate verdict: `PASS`.

This is an operational point-in-time market-data gate, not a profitability claim. The audit explicitly notes each candidate still needs a fresh quote for its exact model market/selection, with its own probability and EV >= +3%. The 98 model observations from the earlier Android scan do not automatically become 98 eligible tips solely because the broad G4 feed is healthy.

### Remaining gates and safe state

- G4: PASS at the above audit time.
- Owner-verified GLOBAL G3: NOT PASSED. The Android scan had 0/98 API-Football team-history calls and 0 browser history results; only 7 prematch fixtures had sufficient same-country model history and 12 lacked enough history. Shared/public OpenFootball archive rows are research-only and do not substitute for owner-verified API-Football history.
- G6: NOT PASSED. No authenticated end-to-end GLOBAL prediction-to-coupon and verified result settlement acceptance has been demonstrated.
- Production source constant remains `GLOBAL_COUPON_GENERATION_ENABLED=false`. Do not enable until owner-verified G3 and G6 independently pass in addition to this live G4 PASS. Do not write test coupons into production or relax evidence/quote/EV thresholds.
- PR #514 code is live and reports exact fresh quote coverage per model market/selection, markets without fresh quotes, raw EV split around +3%, and corrected API-Football quota diagnostics. Missing /status JSON request counters can fall back to documented daily quota headers; unknown quota state is not mislabeled as confirmed RATE_LIMIT.
- The exact market/selection diagnostic is only produced in the new scan summary after the updated page runs another authenticated scan. Do not run a scan blindly during a provider cooldown; use only the user's saved browser key, do not request it in chat, and obey confirmed quota.
- Public archive benchmark run `51394718978` was still running when this checkpoint was written. It is not owner G3 even if it later passes.

### Next handoff

1. Confirm this latest checkpoint commit is merged to main.
2. Run a fresh post-deploy GLOBAL scan only when API-Football local subscription and daily/minute quota are confirmed and available; inspect exact quote-to-market/selection and raw EV counters for each of the 98 candidates.
3. Build sufficient owner-verified same-country team history (minimum four verified results per side, coverage >=55%); rerun owner-source G3 with independent validation/holdout evidence.
4. Implement and pass G6 in an authenticated, verified environment without creating fake production coupons.
5. Keep Global coupon writing disabled until all three gates G3/G4/G6 pass.

