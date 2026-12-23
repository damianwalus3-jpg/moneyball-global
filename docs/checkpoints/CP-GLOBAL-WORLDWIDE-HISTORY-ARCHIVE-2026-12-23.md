# Checkpoint: Global Beta worldwide historical archive — 2026-12-23

## Why this change exists

The production Global Beta scan on 2026-12-23 found 53 worldwide fixtures (49 pre-match), but only 6 pre-match fixtures had enough history and 43 did not. The route deliberately skipped the shared European archive for GLOBAL and read only owner-scoped match_results. API-Football was in shared cooldown, so the optional browser history supplement made zero requests. The scanner could complete the fixture scan but had no independent worldwide history store.

## Implementation on this branch

- Additive migration 0018_global_openmatchday_history_archive.sql creates mb_global_openmatchday_competitions and mb_global_openmatchday_fixtures in D1.
- server/utils/d1-global-openmatchday-archive.ts reads the OpenMatchday index and imports completed senior men's results from reviewed first/second-tier domestic leagues and explicitly allowed cups. It attempts 2026/27 first and 2025/26 as historical backfill; absent files are recorded as source errors, never fabricated.
- The importer is quota-free relative to API-Football. It imports up to three files on demand, prioritizing the current scan's competitions; the existing 15-minute archive cron rotates the remaining catalogue.
- server/utils/d1-global-openmatchday-history.ts reads relevant rows only. Domestic matches require exact country matching. Continental club fixtures require an explicit approved competition and generic federation-country alias; domestic country history is never borrowed for those matches.
- server/utils/d1-prediction-engine.ts recognizes GLOBAL_OPENMATCHDAY_ARCHIVE as shared model history, not owner-verified result data.
- The Global scan merges the shared worldwide archive and existing European archive with owner-verified results, deduplicating same fixtures before model form calculation.
- The archive is not written to owner match_results, predictions settlement, coupon ledger or bankroll rows.
- The UI displays imported/read/used archive counts and identifies the source.

## Data policy and limitations

OpenMatchday's public dataset documents daily updates (not live updates), CSV files named results_<season>.csv, RFC 4180 quoting, nullable fields, and a personal/research/non-commercial license with attribution. This integration is restricted to the private personal analysis workflow. Do not resell, redistribute the raw feed, charge access or present it as a commercial service. Source: https://github.com/oladeeayo/open-matchday

- Minimum history cutoff: 2025-01-01 UTC.
- Blank scores are rejected; blank xG stays null.
- Only completed full-time scores are used.
- Date-only source rows are timestamped at UTC day-end to avoid same-day look-ahead leakage.
- Women's, youth, reserve and excluded competitions are rejected.
- No odds, betting decisions or coupon generation are enabled by this archive.
- A zero archive count is reported honestly; the importer does not claim complete world coverage when a file is absent.

## Validation / deployment

Pending CI and Cloudflare production deploy. Validate:
1. full unit suite, Deno scope tests, TypeScript, build, generated scheduled bundle;
2. migration 18/18 and health schema on all four production D1s;
3. aggregate D1 archive counters and import timestamp;
4. next authenticated Android GLOBAL scan: global_openmatchday_history.fixtures_read, fixtures_added, archive history counts and number of matches with sufficient model history.

Do not mark Global Beta history coverage as complete until production data has been imported and an authenticated scan confirms the real counts.
