# MONEYBALL GLOBAL — 5DollarFootballAPI Community Egypt G3 archive

Date: 2026-12-25 (Europe/Brussels)

## Why this source was added

The 2026-12-25 authenticated owner G3 report had 1,207 owner G3 market targets, with sufficient model sample size but zero owner historical 1X2 triplets. The current OddsPapi discovery account had exhausted its free monthly request quota.

The anonymized G3 report's exact competition breakdown showed:
- Libya Premier League: 192 targets, but the 5Dollar Data Quality page reports 0 finished fixtures in the last 12 months and marks this league Ultra.
- Iran Persian Gulf Pro League: 119 targets.
- Egypt Premier League: 102 targets, all kickoff years 2026.
- Jamaica Premier League: 96 targets.
- Morocco Botola Pro: 92 targets.
- Other countries/competitions have smaller target cohorts.

The 5Dollar Data Quality page currently reports Egypt Division 1 with 273 of 276 fixtures finished in the last 12 months and 100% odds coverage (273/273 finished matches). These are live provider coverage counts and may change. The provider's Community Access is $0 for eligible users and adds one country pack; it includes Bet365 odds and 12 months of results/odds, with no card. User must choose an eligibility statement that honestly applies and select Egypt as their country pack. The free Community pack is separate from the provider's paid Pro tier; full batch fixture-list odds and the complete 130+ league list stay paid.

## Implemented path

- A new owner-scoped importer is added at `/api/d1/scan/global-g3-fivedollar-history`.
- The Worker secret is `FIVEDOLLARFOOTBALL_API_KEY`; it is never accepted from the browser, logged, or stored in Git.
- Only the exact Egypt country pack is considered. The provider league must match country code `EG`, country name `Egypt`, and exact provider competition `Egypt Division 1`.
- Only G3 validation/holdout targets from the existing 2026+ market target set with country Egypt and the explicitly mapped Egypt Premier League label are considered.
- League fixtures are read with the documented `/v1/leagues/{id}/fixtures` endpoint over the 12-month Community window, using the provider's finished status and pagination.
- Matching requires ordered home/away teams and kickoff within ±4 hours. Reverse orientation, ambiguous fixture mappings, and target-to-many links fail closed.
- The odds endpoint is called per matched fixture at `/v1/fixtures/{id}/odds?market=1x2`.
- Only a complete Bet365 opening 1/X/2 triplet is eligible. The documented `opening.opened_at` is used as the true source timestamp. Closing prices in this endpoint example have no timestamp; they are never imported with a fabricated timestamp.
- The source timestamp must be pre-kickoff and no earlier than 14 days before kickoff. Existing G3 triplet integrity rules remain unchanged.
- Provider quote rows are owner-scoped in ODDS D1, with source, provider fixture ID, actual import/capture time and source timestamp preserved.
- Progress is persisted in `moneyball_import_state` and resumed on Worker cron slots every 15 minutes. A manual button can request one bounded step. The first provider request at initialization is also included in the persisted request counter, so resumed steps observe the same pacing rule.
- Rate pacing is at least 3.2 seconds between every provider request, including across UI and scheduled steps; each step is bounded to three fixture-odds requests to stay comfortably below the 20 requests/minute and 300/hour Community caps.

## Source-specific licence, attribution and limits

- Community page: https://5dollarfootballapi.com/community
- League coverage: https://5dollarfootballapi.com/docs/data-quality
- League fixture API: https://5dollarfootballapi.com/docs/league-fixtures
- Bet365 fixture odds API: https://5dollarfootballapi.com/docs/odds
- A public-facing app must display the attribution "Football data by 5DollarFootballAPI" with a link. The G3 panel includes this attribution.
- Raw feed resale or redistribution as a competing feed is prohibited. The app only retains owner-scoped prices for its own G3 model/audit.
- The user's API key must be stored as a Worker secret. Never ask the user to paste it into ChatGPT or commit it to source control.

## What this does not prove

- Data Quality's aggregate Egypt Division 1 odds coverage does not prove that the API's Community country pack returns every one of the owner's 102 target fixtures.
- It does not prove every fixture has an opening timestamp in the required 14-day window.
- One country alone may still be insufficient to provide >=30 validation and >=30 untouched-holdout triplets. The G3 report must prove the split independently.
- This is a historical G3 source only. PropLine supplies a separate prospective free current-odds route for supported leagues. Neither source automatically makes G3/G4/G6 pass.
- No production coupons, coupon legs, settlements, wallet entries, probabilities, EV thresholds or EUROPA records are changed. GLOBAL coupon saving remains disabled until independent G3, G4 and G6 pass.

## Current branch

`feat/global-g3-fivedollar-community-archive-20261225`

Awaiting exact-head Moneyball CI, TypeScript, unit tests, Cloudflare build/deploy and G3/G4/G6 audit review. Do not merge if checks fail.
