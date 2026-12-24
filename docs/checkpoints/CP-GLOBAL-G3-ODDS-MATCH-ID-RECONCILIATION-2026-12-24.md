# MONEYBALL GLOBAL — repair of historical G3 odds linkage in Cloudflare D1

Date: 2026-12-24 (Europe/Brussels)

## Runtime architecture verified from production

The active application runtime is Cloudflare Workers with four Cloudflare D1 databases. The live `/api/d1/health` endpoint returned `backend=cloudflare-d1-free-shards`, `schema_ready=true`, and `main`, `predictions_a`, `predictions_b`, `odds` each `ready=true`, 27/27 migrations, `missing_tables=[]`. `production_cutover=false` remains explicit.

Supabase Edge Function code present in the repository is legacy for this D1 path; this repair changes only the Cloudflare D1 Worker, the ODDS shard query, and the G3 UI/audit. No Supabase migration, secret or data operation is part of this fix.

## User-provided production evidence

The authenticated Android G3 report refreshed at 2026-12-24 14:56–14:57 Brussels showed:
- owner verified history: 722 / 60;
- validation predictions: 72 / 30;
- untouched holdout: 97 / 30;
- historical market validation and holdout: both 0 / 30;
- owner quote rows read: 0;
- prior link-by-provider-fixture rows: 0;
- quote rows rejected by time: 0;
- complete 1X2 triplets: 0;
- ODDS database availability: true.

This means the model history sample exists, the ODDS binding is reachable, but the history target IDs were not linked to the match IDs used by the ODDS archive.

## Root cause established from the active D1 writers and storage schema

- GLOBAL historical imports persist a separate owner `matches.id` for the `API-Football-Global-History` record. Its provider fixture ID is metadata, not the ID used by every quote provider.
- Scanned matches are mirrored into the separate ODDS D1 database. `provider_odds.match_id` points to the ODDS-side `matches.id`.
- The archived MoviOdds quotes were written with provider-specific `provider_fixture_id` values. Those IDs are not API-Football fixture IDs and must not be compared with the history row's `external_id`.
- Therefore the earlier query paths based only on equal internal IDs, or on `MoviOdds.provider_fixture_id == API-Football.external_id`, could return zero even when archived quotes existed for the same real fixture.

## New matching path

1. Query the ODDS-side `matches` table only for the authenticated owner and a ±4 hour kickoff window, using the existing `matches_owner_kickoff_idx`.
2. Candidate rows must have an existing eligible prematch 1X2 quote for that same ODDS owner/match, checked through `provider_odds_owner_match_capture_idx`. The existence check applies the same named-bookmaker/provider filters and the G3 time window: quote timestamp no earlier than 14 days before kickoff and no later than kickoff.
3. In application code, require exact normalized country + competition scope, ordered home team and ordered away team with the repository's existing conservative `teamNamesMatch`, and kickoff difference ≤4 hours.
4. Link a history target only if exactly one distinct ODDS match ID remains. If multiple matches could fit, or one ODDS match would be reused by two different history targets, fail closed and report it as ambiguous.
5. Read the stored 1/X/2 rows from that uniquely linked ODDS `match_id`, projecting them onto the authenticated G3 history target ID/kickoff. Existing quote filters, same-provider/bookmaker triplet requirement and ≤1 hour triplet timestamp spread remain in force.
6. Direct provider-fixture-ID fallback is now API-Football-only. It is not used to equate MoviOdds IDs with API-Football IDs.

## Bounded work and diagnostics

- Candidate queries contain at most 40 G3 targets and run in D1 batches of at most 20 statements.
- Candidate SQL reads one sentinel row beyond its 4,000-row cap. If any candidate query reaches the cap, the entire partial reconciliation fails closed.
- Android G3 exposes: owner archive exists, candidate rows read, unique target links, ambiguous targets, candidates truncated, quote rows linked via ODDS match metadata, direct API-Football fallback rows, and rejection counts by country/competition, home team, away team and kickoff.
- The read-only GitHub audit uses the exact same candidate resolver and quote query as the authenticated G3 endpoint. Its workflow is configured to run after pushes to `main` that change the G3 matching/audit files and upload an anonymized report artifact.

## Safety and unchanged policy

- No provider API requests are made by G3 or the audit.
- No historical price is reconstructed from current prices, public results, team names alone, or a provider-specific ID from another source.
- The 2024+ history cutoff, minimum historical rows, max 17 previous matches per team, chronology/past-only rules, model and baseline calculation, 14-day quote window, named bookmaker, prematch/unsuspended policy and 1X2 triplet integrity are unchanged.
- No prediction, coupon, coupon leg, result, settlement, bankroll or EUROPA row is written. GLOBAL coupon saving remains disabled until independent G3, G4 and G6 gates pass.
- No new migration is required: the production D1 schema already has `matches_owner_kickoff_idx`, `provider_odds_owner_match_capture_idx` and `provider_odds_owner_provider_fixture_idx`; all four live databases are at 27/27.

## Verification status

- A local SQLite regression fixture successfully linked a separate history ID to one ODDS canonical match, ignored another owner's same-fixture decoy, ignored a duplicate candidate without an eligible 1X2 quote, and read exactly three MoviOdds 1/X/2 rows from the matched ODDS `match_id`.
- Local `EXPLAIN QUERY PLAN` used the owner/kickoff and owner/match indexes rather than a full table scan.
- This local test is not a production data result. Do not claim G3 passed until exact-head CI and deployment succeed, and the automatic production read-only G3 audit proves non-zero target quote rows and sufficient validation and holdout market samples. The authenticated Android screen should then confirm the same counters.

- Current branch: `fix/global-g3-link-owner-odds-matches-20261224`.
- No PR has been merged and no production code has been deployed for this checkpoint at the time it was written.