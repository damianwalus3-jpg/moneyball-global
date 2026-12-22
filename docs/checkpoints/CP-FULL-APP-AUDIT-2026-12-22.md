# MONEYBALL — production audit checkpoint 2026-12-22

Date: 2026-12-22 (Europe/Brussels)

## Repository and deployed baseline

- Repository: `damianwalus3-jpg/moneyball-global`
- Branch: `main`
- Verified application-code baseline before this audit note: `92ef3b976416badd1fca83fe129d77746888753f`
- The history-write diagnostics update is deployed from this baseline:
  - CI run `51085689895`: SUCCESS.
  - Cloudflare deploy run `51085689954`: SUCCESS.
  - CI output: 1,087 tests in 92 test files passed.
- This checkpoint and README clarification are follow-up documentation commits; verify their own CI and deployment before describing them as deployed.

## Production health read

Read-only public GET of `/api/d1/health` returned `ok=true`, `schema_ready=true`, and `auth_crypto_ready=true`.

All four production D1 databases were ready:
- `main`: 17/17 migrations, no missing tables.
- `predictions_a`: 17/17 migrations, no missing tables.
- `predictions_b`: 17/17 migrations, no missing tables.
- `odds`: 17/17 migrations, no missing tables.

API-Football and Highlightly configuration booleans were true. No secret values were returned or requested.

## Result synchronization observations

Latest visible automatic results sync run:
- Status: `partial`.
- Due matches: 195.
- Verified results saved: 164.
- Provider errors included API-Football rate limit, TheSportsDB HTTP 429, and ESPN mapping gaps for Romania / Liga I and Malta / FA Trophy.
- TheSportsDB stopped additional calls after the first 429; this is intentional rate-limit protection.
- Dual-source agreement remains mandatory. Unconfirmed or mismatched results must not be forced into settlement.
- The latest run showed zero predictions/coupons settled. Pending coupon-leg diagnostics showed the remaining five legs had future kickoffs; this is not evidence of a settlement failure.
- Finance integrity diagnostics over the reported 24-hour window showed zero duplicate returns, missing required returns, return mismatches, stake-count mismatches, or bankroll-balance mismatches.

Interpretation:
- The partial provider sync is a coverage/availability limitation, not permission to weaken confirmation rules.
- Improve retry scheduling, provider mapping coverage and health visibility without reducing the independent-source agreement requirement.
- Add an explicit count of due fixtures that remain unmatched/unconfirmed by reason and provider, and make the UI distinguish `partial` from `success`.

## Migration and rollback

Production health currently reports:
- `user_data_migrated=true`
- `odds_dependencies_migrated=true`
- `provider_odds_migrated=true`
- migration markers for core, predictions A/B, odds dependencies and provider odds: `complete`
- `production_cutover=false`

Do not infer that the full cutover is complete from import markers. Keep Supabase intact as rollback/source until authenticated Android E2E, owner isolation, active-route verification and rollback rehearsal all pass, then require explicit cutover approval.

README migration-boundary wording was corrected to match this distinction.

## GLOBAL Beta blocker — do not bypass

- GLOBAL remains analysis-only; coupon generation, bankroll writes and settlement remain disabled.
- Production history import has not yet been proven with a successful real API-Football payload.
- Synthetic D1 FK probe previously passed; this proves the parent/child schema and synthetic two-batch path, not the real provider payload path.
- Current diagnostics work captures transaction-level D1 batch exceptions, including batch offset/size and bounded native cause, and adds raw/eligible history row counts without exposing provider payloads.
- Next acceptance: one authenticated Android GLOBAL Beta + history scan after the provider cooldown. Do not repeatedly retry or expose the locally stored API key.
- Then rerun G3 chronological validation; require at least 60 eligible genuine GLOBAL history fixtures and a true model gate pass.
- G4 must prove real, fresh, same-snapshot prematch quote coverage and immutable quote audit.
- Only after G3/G4 pass, review G5 independently; implement and verify G6 separate GLOBAL settlement before enabling any GLOBAL coupon writes.
- Never reuse Europe history as GLOBAL history and never weaken existing thresholds.

## Open PR review snapshot

Open PRs were inspected on 2026-12-22. Several older PRs are based on stale main commits and report merge conflicts; do not merge them blindly. In particular:
- PR #480 GLOBAL FK diagnostic branch is not mergeable against current main and must be reconciled, not force-merged.
- PR #476 G3 benchmark is gated by missing real GLOBAL history.
- PR #475 G5 coupon generation must remain draft/disabled until G3/G4 and later G6 acceptance.
- PR #364 finance statistics, PR #348 MEGA benchmark, PR #340 archive retry, PR #335 network diagnostics, PR #312 coupon shortlist benchmark and PR #245 coupon archive need rebasing/review against current main before any merge.
- PRs #155/#156 are old auto-coupon branches; do not merge without checking that they cannot duplicate or bypass current policy gates.

## Next engineering priorities

1. Confirm real GLOBAL history persistence; diagnose the precise failed D1 statement with the new bounded error detail.
2. Run G3 on genuine GLOBAL data; no activation without the minimum sample and out-of-sample validation.
3. Verify G4 quote freshness, same-bookmaker triplets, same-scan association and immutable audit.
4. Improve result-sync coverage and retries while preserving dual-source agreement and provider cooldowns.
5. Rebase and review coupon finance statistics, settlement reconciliation, archive UX and mobile diagnostics as separate changes.
6. Run authenticated Android E2E for EUROPA and GLOBAL, owner-isolation tests, backup/restore and rollback rehearsal.
7. Only then consider production cutover and GLOBAL coupon activation.

## Progress reporting rule

Do not raise any project completion percentage from this checkpoint alone. Report a percentage only after the project-wide denominator and completed acceptance criteria are recalculated from verified evidence. Distinguish code merged, CI passed, deployed, and production behavior confirmed.
