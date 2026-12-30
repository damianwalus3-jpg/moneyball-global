# Checkpoint: GLOBAL fixture discovery source union — 2026-12-30

## Scope

Stage 1 only: worldwide fixture discovery/import for GLOBAL. EUROPA predicates, history selection, odds, G3/G4/G6 and coupon-generation flags are intentionally unchanged.

## Production issue identified in main

When the browser supplied a successful canonical API-Football fixture payload, the server used that list as primary. For EUROPA it also fetched the independently filtered same-day FootyNomad list and merged non-duplicate fixtures. GLOBAL explicitly substituted an empty supplemental list, even when the API-Football response was valid but empty or only covered part of the day. As a result, Global Beta could silently miss fixtures available from the existing second source.

This was a source-union gap, not evidence that API-Football's daily endpoint requires pagination. API-Football's own documentation describes `/fixtures?date=YYYY-MM-DD` as returning all scheduled fixtures globally for that date. Do not add `page=` to `/fixtures` without provider-specific evidence. See API-Football guide: https://www.api-football.com/news/post/how-to-get-started-with-api-football-the-complete-beginners-guide

## Change on branch

Branch: `fix/global-fixture-source-union-20261230`

- `server/routes/api/d1/scan/run.post.ts`: if a canonical browser fixture response exists, fetch FootyNomad fixtures in the same scan scope (`global` or `europe`) and same Brussels date as a supplemental feed. This now includes GLOBAL. The API-Football list stays primary.
- Existing `mergeSupplementalDailyFixtures` keeps cross-provider fixture identity deduplication conservative and avoids replacing the primary API-Football record.
- If the API-Football payload is valid but has zero eligible fixtures, the supplemental global FootyNomad list can still populate the scan.
- If FootyNomad fails, its error is contained in the existing source diagnostic; the primary list is retained.
- `server/utils/d1-daily-fixture-merge.test.ts`: added GLOBAL tests for supplemental worldwide matches, overlap deduplication and an empty primary list.

## Guardrails retained

- GLOBAL still uses the existing Brussels-day window and reviewed senior men's competition eligibility rules.
- Geographic Europe / UEFA remains excluded from GLOBAL.
- No new API-Football calls or quota increase.
- No history, odds, predictions, coupons, settlements or wallet changes.
- `GLOBAL_COUPON_GENERATION_ENABLED` remains disabled; analysis-only gates remain unchanged.

## Validation / deployment

PR CI and production deployment are pending. Do not mark Stage 1 complete until CI passes and the change is merged/deployed. A real authenticated scan from the user's Android browser is still required to validate the locally stored API-Football key and live provider coverage.
