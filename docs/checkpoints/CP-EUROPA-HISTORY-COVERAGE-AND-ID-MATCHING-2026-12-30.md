# CP — EUROPA history coverage, provider identity matching and archive throughput

Date: 2026-12-30 (Europe/Brussels)
Branch: `fix/europa-history-coverage-and-backfill-20261230`
Base: current `main` at branch creation.

## User objective

Use the best available sources so each upcoming EUROPA fixture has at least ten distinct, verified, in-scope prior matches for each team before it can qualify for coupon analysis. Never invent scores, statistics, xG, IDs or team aliases. If a team genuinely has fewer than ten eligible prior matches, report the shortfall and keep the coupon eligibility gate closed.

## Production data observed before this branch

Read-only production `/api/d1/health` snapshot:
- All four D1 databases were ready at 36/36 migrations, no missing tables.
- Shared OpenFootball archive: 147/147 league-season rows complete; 30,410 imported fixture/result records.
- Separate EUROPA CC BY 4.0 public-results dataset: 68/68 selected European competitions; 36,087 results; 28 countries; archive starts 2024-01-01.
- API-Football key was configured. The user's Android scan showed 7,347 of 7,500 daily requests remaining; this is remaining quota, not consumed quota.
- These are separate source counters, not a deduplicated unique-match total. Do not blindly add them or equate archive completeness with per-team readiness.

## Source decision

Keep the existing sources as the primary strategy:
1. API-Football Pro for current fixtures, stable team identities and provider history.
2. The CC BY 4.0 European public-results archive for additional historical results from 2024.
3. OpenFootball for supplementary open historical results.
4. Existing owner-verified D1 results remain part of the authenticated user's history.

Do not buy Sportmonks, football-data.org or a higher API-Football tier yet. The user's API-Football quota has ample daily headroom, and current production sources already contain substantial European data. A paid second provider should only be evaluated after the new ID-aware matcher and current import queues are measured on the exact blocked teams. This avoids paying for overlapping history before proving a coverage gap.

## Problems addressed in this branch

### 1. Stable API-Football identity matching

- Daily API-Football fixture mapping now carries positive home and away provider team IDs in-memory.
- The scan fixture type preserves these optional IDs through the existing fixture merge/save path for the active scan.
- Historical API-Football archive query results now carry the archive source and both provider team IDs.
- The shared archive query can locate API-Football records by exact provider team ID within the same country, in addition to the existing conservative team-name token search.
- The per-target fallback query used on D1 resource/bind-variable errors also accepts exact provider team IDs.
- The history row parser exposes IDs only when the underlying archive row is explicitly sourced from `API-Football`. Public CC BY/OpenFootball rows do not receive fabricated IDs.
- `summarizeTeamForm` can match an archived API-Football row by exact provider ID when a club's historic name differs. Country, completed integer score, strict pre-kickoff cutoff, duplicate/market policies and history start windows remain enforced. Owner-verified and public rows still rely on conservative name matching.

### 2. Bounded archive import throughput

- Archive worker limit raised from 2 to 4 requests per 15-minute Cron slot: maximum 384/day.
- This is approximately 5.12% of the 7,500/day API-Football Pro allowance, before other app usage.
- The one-second inter-request delay and shared API-Football circuit breaker remain unchanged.
- Season catalogue lookup now orders newest season first. Current/newest fixture and standings work already retains the existing current-season/newest-first ordering.
- Tests assert the daily ceiling and catalogue order.
- This change improves bounded archive progress; it does not claim that every API-Football league/season is covered.

### 3. EUROPA history visibility

- The scan completion notification now includes per-team browser-history readiness details in EUROPA as well as GLOBAL: teams with >=10 results, short samples, pending teams, and example team counts.
- This distinguishes transport completion (`complete`) from actual 10/10 readiness (`history_ready`).

## Existing browser team-history behavior retained

- The browser history importer first requests up to 99 recent fixtures per target team.
- If fewer than ten verified, eligible European results are available, it discovers available team seasons and continues through eligible prior seasons from 2024 onwards, subject to the existing request budget.
- Cache uses distinct provider fixture IDs; short European samples expire sooner than full samples.
- The browser history transport can complete while a team still has fewer than ten eligible games. The new UI makes that distinction visible.
- No minimum-history gate is lowered. A target with fewer than ten remains ineligible.

## Tests added/updated

- API-Football fixture mapper preserves home and away provider team IDs.
- Model-history summarizer accepts an exact API-Football ID across a club-name alias but does not use a provider ID for a public row without one.
- Archive search plan emits bounded country-scoped identity entries.
- Broad archive SQL carries provider IDs, binds the identity entries and parses only API-Football-sourced IDs.
- Target-batched fallback query receives the same provider IDs.
- Archive worker test asserts the 384/day cap and newest catalogue ordering.
- The scan UI history notification remains separately visible from the general scan summary.

## Safety and data boundaries

- EUROPA only; GLOBAL's coupon selection and history policy are unchanged.
- History cutoff remains strictly before each target kickoff. No future, live, postponed or unverified score is used.
- Minimum ten distinct verified prior matches per team and existing model-coverage / probability gates are unchanged.
- Public data without stable provider IDs remains name- and country-matched; no fuzzy cross-country or ID inference is added.
- No bookmaker odds, xG, injury, lineup or standings values are invented.
- No production D1 writes, coupons, settlements, wallet or bankroll data were changed during this branch work.

## Validation and release boundary

- Source changes and regression tests are committed to this feature branch.
- Full test suite, type-check and production build have not yet been confirmed.
- No merge, D1 migration, production deployment or authenticated Android end-to-end scan has occurred.
- Cloudflare PR preview build and automated checks must pass before merge.
- After deployment, run an authenticated EUROPA scan on Android and check per-team 10/10 readiness, then compare the affected fixtures' selected historical rows and counts.
- Only a fresh production scan can prove which fixtures now have full history. Do not claim every match has ten until the live per-team diagnostics show it.
