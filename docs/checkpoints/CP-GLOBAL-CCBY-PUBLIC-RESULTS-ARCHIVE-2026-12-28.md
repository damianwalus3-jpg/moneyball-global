# CP-GLOBAL-CCBY-PUBLIC-RESULTS-ARCHIVE — 2026-12-28

## Purpose
Supplement GLOBAL team-form history for five non-European senior men's
competitions not represented in the current OpenFootball World match archive.

## Upstream source and licence
- Dataset: https://github.com/ddevetak/football-results-dataset
- Author: ddevetak
- Licence: https://creativecommons.org/licenses/by/4.0/ (CC BY 4.0)
- Source README documents 76,805 matches from 92 leagues across 42 countries,
  and states that betting odds, xG, shots, lineups and the current season are
  not included.
- Attribution stored in imported D1 rows: Football Results Dataset by ddevetak,
  licensed under CC BY 4.0.

## Exact allow-list / eligible 2024+ rows

First batch:
- India — Indian Super League: 247
- Kuwait — Kuwait Premier League: 188
- South Korea — K League 1: 396
- South Korea — K League 2: 507
- Thailand — Thai League 1: 480
- Subtotal: 1,818.

Second non-overlapping batch:
- Brazil — Série A 2024: 380
- Brazil — Série B 2024: 373
- China — Super League 2024: 240
- Japan — J1 League 2024: 380
- Japan — J2 League 2024 and 2025: 760
- Saudi Arabia — Pro League 2025-26: 306
- Saudi Arabia — First Division 2024-25 and 2025-26: 613
- Morocco — Botola Pro 2025-26: 240
- Subtotal: 3,292.

Combined eligible source rows: 5,110 across thirteen competition/season datasets.
Exact season labels exclude every overlap already present in OpenFootball (for
example Brazil/China/Japan J1 2025, Saudi Pro 2024-25 and Morocco 2024-25).

All 2023 / 2023-24 data excluded. Egypt and women's competitions excluded.
Only rows with valid full-time score and strict UTC kickoff timestamp imported.

## Isolation and model usage
- Dedicated D1 table: mb_global_public_results.
- Row-level metadata: source key/name, CC BY 4.0, licence URL, upstream CSV
  URL, transformation note, import timestamp.
- Only GLOBAL_ARCHIVE history reads this table.
- EUROPA reads never access this table.
- Each GLOBAL target uses strict pre-kickoff bounds: public.kickoff_at is
  earlier than that target's kickoff.
- No records are copied into owner-verified match_results, provider_odds,
  immutable bookmaker odds snapshots, coupon legs or bankroll transactions.
- Historical-odds G3 evidence and G4 exact-price rules remain unchanged.

## Current extension branch
feat/global-ccby-results-archive-more-world-leagues-20261228

Adds:
1. Reuse deployed migration 0030_global_public_results_archive.sql (no new table);
2. RFC 4180 CSV parsing and exact thirteen-competition/exact-season allow-list;
3. one CSV league/season dataset file per 15-minute archive slot, with per-dataset state,
   resumable progress and bounded error backoff;
4. broad and resource-safe per-target GLOBAL-only history query unions;
5. regression tests for 2024+ filter, Egypt/women exclusion, CC BY attribution,
   exact UTC kickoff, GLOBAL-only access, pre-kickoff cutoffs and per-target
   parameter bindings;
6. health aggregate status and attribution documentation.

## Last verified production baseline before this expansion branch
PR #688 had merged and deployed before this additional manifest extension:
- all four D1 databases ready at 30/30 migrations;
- OpenFootball source manifest 146 files;
- 146 OpenFootball league seasons, 140 complete, 6 failed, zero running;
- 29,557 imported match results;
- public CC BY importer then completed its first production file: India ISL,
  247 imported results across two league-seasons; 1/5 files completed before
  this expansion branch was created.

G3 remained BLOCKED for lack of the required 30 validation and 30 untouched
holdout exact pre-kickoff bookmaker 1X2 triplets. API-Football recent odds
history was deferred by shared results_sync cooldown; OddsPapi free quota had
its next reset at 2027-01-01 00:00 UTC. G4 most recent audit PASS. G6 remained
BLOCKED because there was no official GLOBAL coupon lifecycle or settlement.

## Deployment status
This branch is not yet merged or deployed at checkpoint creation. At checkpoint revision time, production health had verified 247 public results
from India (1 completed file). Do not claim the full 5,110 candidate results
are present until health reports all completed import files and the actual
imported_results count. This branch expands the resumable queue from 5 to 13.
