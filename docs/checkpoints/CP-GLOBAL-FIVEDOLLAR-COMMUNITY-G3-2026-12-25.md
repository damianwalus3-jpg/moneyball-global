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


## Final verification — 2026-12-25 18:28 UTC

### Merged and deployed
- PR #625 merged the Egypt Community G3 importer into `main`.
- Post-merge commit: `fa76313d61a5da43bc5678c41d95c01d7be1ba6e`.
- PR #628 merged a documentation-backed PropLine traditional-sportsbook allowlist, including the Belgian bookmaker keys `toto`, `ladbrokes_be` and `napoleon`; it excludes DFS, exchanges, prediction markets, sweepstakes-only and copy-book variants.
- Latest post-merge commit: `0e9be8f7a81dcbbb109072d9c376ca5e21ed2348`.
- Latest Moneyball CI: run `51828809674`, SUCCESS.
- Latest Cloudflare deployment: run `51828809647`, SUCCESS.
- Production health: `schema_ready=true`; main, predictions_a, predictions_b and odds each have 27/27 migrations and no missing tables.
- The Vercel preview status is still failing with a build-rate-limit/upgrade notice; this is separate from the successful Cloudflare Worker production deployment.

### Production dependencies still missing
Health reports:
- `propline_api_key_configured=false`.
- `fivedollar_community_api_key_configured=false`.
- FiveDollar Community import: `not_started`; zero pages queried, zero matched fixtures and zero saved quotes.

No key is stored in this repository or conversation. The owner must create a free PropLine key and, if honestly eligible, activate 5DollarFootballAPI Community Access with Egypt selected, then add both as Cloudflare Worker secrets:
- `PROPLINE_API_KEY`
- `FIVEDOLLARFOOTBALL_API_KEY`

PropLine Free documentation currently lists 1,000 requests/day, 5 requests/second sustained and a 10-request burst. The integration paces bulk sport requests at 250 ms and accepts only documented traditional sportsbook keys.
5Dollar Community provides one chosen country pack, Bet365 odds, up to 12 months of history and 300 requests/hour (20/minute); the Egypt importer writes only actual Bet365 1/X/2 opening triplets with the real `opened_at` timestamp inside the existing G3 14-day window.

### Gates — not passed
- G3: importer not started because the Community key is absent. No new validation/holdout triplets are claimed. Existing requirements remain at least 30 validation and 30 untouched-holdout market triplets.
- G4: latest available audit is still `PARTIAL_INSUFFICIENT_GLOBAL_FIXTURE_COVERAGE` (150 fresh rows, 2 fresh GLOBAL fixtures, 8 bookmakers); it is not PASS.
- G6: latest available audit remains `G6_BLOCKED` because there is no official GLOBAL coupon, no dual-source verified coupon result and no official GLOBAL settlement in the 24-hour window.
- `GLOBAL_COUPON_GENERATION_ENABLED=false`; production cutover remains false. EUROPA, wallet and ledger data are unchanged.

### Next owner actions
1. Add `PROPLINE_API_KEY` as a Cloudflare Worker Secret to enable the free current-odds fallback.
2. Activate 5Dollar Community Access only under a truthful eligibility statement, choose Egypt, and add `FIVEDOLLARFOOTBALL_API_KEY` as a Worker Secret.
3. In the authenticated Moneyball G3 panel, press **Uzupełnij historyczne G3 · Egypt/Bet365** once. Cloudflare resumes the bounded import automatically; then rerun the G3 report.
4. Trigger a fresh GLOBAL scan and rerun the production G4 audit after PropLine is configured.
5. Keep G6 closed until a controlled real virtual coupon E2E produces a dual-source verified result and exactly one correct wallet settlement.

Do not raise any gate or enable coupon writes until each independent production audit reports PASS.
