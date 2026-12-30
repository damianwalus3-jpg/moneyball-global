# CP — EUROPA verified history identity matching and archive catalogue priority

Date: 2026-12-30 (Europe/Brussels)
Branch: `fix/europa-history-id-matching-and-catalog-priority-20261230`

## Objective

Improve the number of real, distinct, verified pre-kickoff results that Moneyball can correctly attribute to each EUROPA team. A fixture qualifies for coupon analysis only when both teams have at least 10 eligible prior results. Missing history is never manufactured and the 10/10 requirement is not relaxed.

## Production baseline reviewed

Read-only production health snapshot before this branch:
- All four D1 databases were ready at 36/36 migrations, no missing tables.
- OpenFootball archive: 147/147 league-season entries complete and 30,410 imported fixture/result rows.
- Separate EUROPA public-results dataset: 68/68 selected competitions complete, 36,087 results, 28 countries, history from 2024-01-01.
- API-Football key configured.
- The latest Android scan screenshot showed 7,347 of 7,500 daily API-Football requests remaining. This is remaining quota; no paid plan upgrade was justified by that snapshot.
- The source counters are independent and overlap. They are not a deduplicated unique-game count and do not prove every team has ten prior eligible matches.

## Provider choice

Keep API-Football Pro as the primary current/history provider and use the existing OpenFootball and CC BY 4.0 datasets as supplements. No additional paid provider is being purchased or integrated now. The existing plan has daily quota headroom, and the most immediate gap was attribution of archived rows to teams whose names changed, not a proven need for another data vendor.

The production `main` branch already contains the archive throughput change: 5 requests per 15-minute run (up to 480/day), 500 ms inter-request spacing and the shared rate-limit circuit breaker. This branch preserves that existing limit; it does not lower it. It adds newest-season-first ordering for the separate league catalogue queue.

## Changes in this branch

### Exact provider identity
- Daily API-Football fixture mapping now carries positive home and away provider team IDs in-memory.
- D1 scan fixture types preserve the optional IDs to both team-history calculations in the active scan.
- Historical API-Football archive rows now expose their native `home_team_id` and `away_team_id` through the broad and bounded per-target archive queries.
- Broad archive reads can locate API-Football rows by exact team ID within the same country, in addition to the existing conservative name search.
- The per-target fallback query used after D1 resource/bind-variable errors supports the same identity lookup.
- The row parser exposes provider IDs only when `fixture_source='API-Football'`. CC BY 4.0 and OpenFootball rows keep NULL provider IDs and continue to rely on conservative name matching.
- The model's team-form summarizer can match a historical API archive row by exact provider ID if a club's label changed (for example, an official short/full name difference).
- Existing country, completed-result, integer-score and strict pre-kickoff filters remain active.

### Archive catalogue
- API-Football season catalogue discovery now processes the newest season first.
- The current/newest-first ordering of fixture seasons and standings work is unchanged.
- The existing 480/day bounded importer ceiling, 500 ms gap and provider cooldown/circuit breaker are unchanged.

### EUROPA scan visibility
- The detailed API-Football history notification is now outside the GLOBAL-only branch, so it is shown after EUROPA scans too.
- It distinguishes teams with at least 10 results, short samples, pending teams, and example team counts. Browser transport completion is not presented as proof that all teams have 10 usable results.

## Regression tests added

- Daily API-Football fixture mapper preserves both provider team IDs.
- The model-history summarizer matches a name alias by exact API provider ID, while a public row without a provider ID does not inherit that identity.
- Archive search plan emits bounded country-scoped identity entries.
- Broad archive SQL binds identity entries, selects API-Football provider IDs and parses them only from the API-Football source.
- Target-batched fallback query receives both provider IDs.
- Archive catalogue test asserts newest-first ordering.
- Existing API request budgets and team history thresholds are unchanged.

## Data coverage boundary

- Public-results and OpenFootball source counters do not imply every target club is covered.
- API-Football archived team IDs rescue exact aliases for rows in the API archive. Public rows without IDs remain name-matched; the system will not use broad fuzzy matching to guess identity.
- A club with fewer than ten prior eligible results even after these improvements remains blocked. Newly promoted clubs and competitions with limited source history may genuinely have fewer than ten results in the allowed period.
- The browser team-history fetch still uses up to 99 recent fixtures and its existing season continuation logic. The shared archive matcher and the browser account-history readiness are separate checks; the new scan notification exposes the browser-side counts.

## Safety and scope

- EUROPA only; GLOBAL coupon generation, model gates and bankroll behavior are unchanged.
- The ten-match history threshold, model coverage threshold, probability gates, and all price/EV rules are unchanged.
- No bookmaker prices, xG, lineups, injury data or results are fabricated.
- No production D1 writes, coupons, settlements, wallet or bankroll rows were altered during this branch work.
- No schema migration is required by these code changes.

## Validation and release boundary

- Source changes and regression tests are committed to this feature branch.
- Full test suite, type-check and production build are not yet confirmed.
- No PR merge, production deployment or authenticated Android end-to-end scan has occurred.
- Cloudflare PR preview build and automated checks must pass before merge.
- After deployment, run an authenticated EUROPA scan on Android and inspect the per-team 10/10 counts. A current scan is required to prove whether each actual fixture now has full history.
