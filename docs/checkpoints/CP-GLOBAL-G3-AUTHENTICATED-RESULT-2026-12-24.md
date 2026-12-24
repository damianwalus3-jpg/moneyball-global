# MONEYBALL GLOBAL — authenticated G3 report and historical odds gap

Date: 2026-12-24 (Europe/Brussels)
Production main before this diagnostics UI change: `5047ae55776cc1ea4b9b78c9ef6be9fc7c3a97f2`

## User's Android screenshots — 13:57–13:58 Brussels

The authenticated G3 report was successfully generated after the D1 archive-resource fix.

Observed values:
- G3 history owner's verified fixture targets: **722** (minimum 60).
- Chronological validation forecasts evaluated: **72** (minimum 30).
- Untouched chronological holdout evaluated: **97** (minimum 30).
- Owner source rows fetched: **1,883 / 2,500**; not truncated.
- Shared archive rows used only as model history: **371**.
- Market 1X2 consensus: **0 complete bookmaker triplets**.
- Market validation sample: **0 / 30**.
- Market untouched-holdout sample: **0 / 30**.
- The UI displays the warning "BRAK PRÓBY HISTORYCZNYCH KURSÓW"; G3 has not passed.

Model versus transparent same-competition baseline:
- Validation accuracy: 52.8% vs 33.3%.
- Validation Brier: 0.6253 vs 0.6873.
- Validation log loss: 1.0431 vs 1.1290.
- Validation top-label ECE: 0.0965 vs 0.0742.
- Holdout accuracy: 47.4% vs 36.1%.
- Holdout Brier: 0.6208 vs 0.6658.
- Holdout log loss: 1.0387 vs 1.0961.
- Holdout top-label ECE: 0.0627 vs 0.0481.

Interpretation:
- The G3 route and archive query now respond; this is no longer the former D1 overload incident.
- History sample minimums and model-vs-baseline Brier/log-loss checks are met on the displayed report.
- Both chronological market samples remain zero. The correct gate remains `BLOCKED_MARKET_COMPARISON_UNAVAILABLE`; no G3 pass can be claimed.
- The ECE values shown are within the current +0.03 tolerance against the baseline. This does not substitute for the missing market benchmark.
- G4 and G6 are still separate gates, and GLOBAL coupon writes remain disabled.

## Why old market prices cannot be fabricated or freely backfilled

### Existing API-Football data
Official API-Football documentation states that pre-match odds are generally offered 1–14 days before kickoff, updated about every three hours, and only seven days of odds history are retained. The API cannot be used to reconstruct all owner-captured 2024–2026 snapshots after the fact:
- https://www.api-football.com/documentation-v3 (Odds / Pre-Match)

The application therefore correctly requires previously saved owner-scoped rows in the ODDS D1 database. It must not substitute:
- current prices for past fixtures;
- public OpenFootball scores as bookmaker prices;
- a price from a different fixture, bookmaker or selection;
- estimated/implied prices in place of a missing 1X2 triplet.

### External historical sources researched
- **The Odds API:** official documentation describes historical snapshots from 6 June 2020; 10-minute intervals initially and 5-minute intervals from September 2022. The historical-odds endpoint is restricted to paid plans. Historical coverage can be discovered on any plan, but no API key is configured in this project and no paid request has been made. Its published Starter free plan shows 500 credits/month without historical odds; the $30/month plan shows 20,000 credits/month with historical odds. Exact GLOBAL competition, event and bookmaker coverage must be probed before buying or importing anything.
  - https://the-odds-api.com/historical-odds-data/
  - https://the-odds-api.com/liveapi/guides/v4/
  - https://the-odds-api.com/
- **Football-Data.co.uk:** free CSV data covers selected leagues/seasons, but its owner explicitly restricts use to private personal/academic research and excludes commercial or automated AI-training/scraping uses. It is not a suitable automated GLOBAL AI import source under its published rules.
  - https://football-data.co.uk/data.php/
  - https://football-data.co.uk/contact.php
- **Football-Charts:** its published historical odds archive is paid (€29 for one league / €199 for all 98 leagues) and covers opening/closing prices for 2020/21–2025/26. It is an alternative to review, not a free data source, and its own terms/coverage must be checked before use.
  - https://www.football-charts.com/csv-downloads

No external service was billed, no provider key was requested in chat, and no quote data was imported.

## Existing forward-capture path

- The authenticated GLOBAL scan already imports named-bookmaker pre-match 1X2 rows to the separate ODDS D1 `provider_odds` table.
- `stableOddsQuoteId` deliberately uses provider + fixture + bookmaker + market + selection, not the capture timestamp. A repeated scan updates the one row for that exact quote rather than creating duplicate rows. The last pre-kickoff quote remains after the fixture is no longer eligible for the upcoming-fixture scan.
- G3 reads the rows by the exact owner ID and target match ID, requires a valid provider/bookmaker, prematch state, unsuspended price, exact 1/X/2 selection, and a pre-kickoff timestamp no more than 14 days old. It only counts a triplet when all 3 outcomes belong to the same fixture + provider + bookmaker and their timestamps are within one hour.
- Once a future fixture has been scanned before kickoff and its result is subsequently owner-verified through the independent result sources, it can become a chronological G3 target with a real stored pre-match quote.
- This is prospective capture; it does not instantly supply missing 2024–2026 quotes. The validation and untouched-holdout blocks must each accumulate at least 30 exact market-consensus fixtures.

## UI diagnostic improvement in this branch

The existing G3 endpoint already returns:
- ODDS database availability;
- number of owner-scoped 1X2 quote rows read for eligible historical target IDs;
- rows rejected by the quote-time/selection validation;
- number of complete same-provider/bookmaker 1X2 triplets.

The Matches screen previously showed only the complete-triplet count and validation/holdout coverage. This branch exposes the raw row count, rejected-row count and ODDS DB availability, and shows a reason-specific warning when market coverage is zero. It does not change benchmark eligibility, model calculations, source policy or any write path.

## Next safe route

1. Deploy the diagnostics UI and inspect the new counters on the next authenticated G3 refresh.
2. If the owner 1X2 row count is zero, continue capturing quotes prospectively during normal GLOBAL scans; wait for enough verified completed fixtures in both chronological blocks. Do not force a PASS.
3. If an immediate historical benchmark is required, the owner must explicitly approve a paid archive provider and add its key to a Worker secret. First use the provider's free coverage-discovery endpoint (if available) to prove exact sport, league, event and bookmaker coverage; only then estimate requests/cost and design a separately labelled external benchmark. Never classify such rows as owner-captured quotes.
4. Keep `GLOBAL_COUPON_GENERATION_ENABLED=false` until owner G3, live G4 and real G6 independently pass.

This checkpoint records the observed screenshot and the outstanding evidence gap. It does not claim G3, G4 or G6 passed as a consequence of this UI change.
