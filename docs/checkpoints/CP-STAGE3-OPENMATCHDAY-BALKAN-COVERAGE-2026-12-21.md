# Stage 3 — verified OpenMatchday coverage for Albania and Bosnia

Date: 2026-12-21 (Europe/Brussels)

## Baseline

- Production main before this branch: `aecee7657a608f200687e3c68ae0fcc5d6a42c3a`.
- PR #398 already merged and deployed; Worker `a007d383-fa2e-42e7-8ee1-3c2503474177`.
- OpenMatchday result fetches remain capped at 8 CSV files per scheduled run.
- Existing exact-team, Brussels calendar-day, kickoff-window, and independent-source confirmation rules remain unchanged.

## Live source validation

Fetched the public 2026/27 CSVs from the OpenMatchday repository:

- `data/ALB_1_abissnet-superiore/results_2627.csv`
  - Latest result date in the live file: 2026-12-20.
  - Exact row: Egnatia 1-1 Dinamo City, 18:30, source `soccerway`.
- `data/BIH_1_wwin-liga/results_2627.csv`
  - Latest result date in the live file: 2026-12-20.
  - Exact row: Velez Mostar 1-3 Borac Banja Luka, 13:00, source `soccerway`.
- Current result files also exist for `HUN_1_nb-i`, `CRO_1_hnl` and `ROU_1_liga-1`; those three mappings were already present in Moneyball.
- The latest rows inspected for Albania and Bosnia each have only one independent source label (`soccerway`). These rows are therefore observations, not verified outcomes by themselves. They still require an agreeing independent feed before settlement.

## Code changes prepared on this branch

Branch: `fix/stage3-openmatchday-albania-bosnia-20261221`

1. Added exact OpenMatchday folder rules:
   - Albania Superliga / Abissnet Superiore → `ALB_1_abissnet-superiore`.
   - Bosnia / Bosnia and Herzegovina Premijer Liga / WWin Liga → `BIH_1_wwin-liga`.
2. Added country alias normalization for Bosnia and Herzegovina and BIH.
3. Kept Albania's 1st Division explicitly unsupported. It is not mapped to the Albanian top division.
4. Existing HUN/CRO/ROU mappings remain unchanged. No assumptions or renamed folders were introduced.
5. The 8-file per-run limit, coupon-priority ordering, source allowlist, and exact match/score confirmation policy remain unchanged.

## Regression tests added

- Selects the verified ALB and BIH folders from the league metadata used by Moneyball.
- Supports both Bosnia and Bosnia and Herzegovina country labels.
- Does not map Albania's 1st Division or Malta's FA Trophy to another competition.
- Parses the real published Albania 20 December score fixture but rejects it as a result without an independent primary source.
- Parses the real published Bosnia 20 December score fixture but rejects it as a result without an independent primary source.

## Scope gaps explicitly left unsupported

The live `master` tree's 2026/27 results file list did not contain corresponding result CSV folders for Kosovo, Malta, San Marino or Gibraltar. The inspected tree also had no Albanian second-tier result CSV. Those ESPN-unmapped labels remain unsupported by OpenMatchday; do not guess a folder or league ID.

## Verification gates

- Full CI, TypeScript, build, Cron bundle check and Wrangler dry-run must pass before merge.
- After merge/deploy, inspect the next production result-sync summary:
  - `openmatchday_competitions_queried` should include `ALB_1_abissnet-superiore` / `BIH_1_wwin-liga` when matching pending fixtures are present and selected within the rotating 8-file budget.
  - The provider must continue to be independent evidence only; a one-source OpenMatchday result must not settle a match.
  - Confirm a new Highlightly run after PR #397 shows `coupon_pending_matches_loaded` and `coupon_priority_dates_available`.
  - Confirm a new result-sync run after PR #398 exposes the redacted `api_football_cooldown_diagnostic_detail`.
- No production score, prediction, coupon or bankroll rows were altered by this change.
- Keep `production_cutover=false`; authenticated Android end-to-end testing and a real coupon settlement remain required for Stage 3 completion.
