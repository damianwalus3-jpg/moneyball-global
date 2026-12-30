# CP — OpenFootball real-source parser repair — 2026-12-30

## Production baseline before this repair
- EUROPA CC BY 4.0 archive: **68/68 leagues**, **36,087 results**, 28 countries, from 2024-01-01.
- Shared OpenFootball archive: **147 league-seasons**, 141 complete, 0 running, 6 failed, 29,861 imported results.
- The six failed rows were exposed through the sanitized public health diagnostic added in PR #803:
  - 2026 Czech Republic — Czech First League
  - 2026 Greece — Super League Greece
  - 2026 Scotland — Scottish Premiership
  - 2026 Switzerland — Swiss Super League
  - 2026 Turkey — Super Lig
  - 2024 Nigeria — Nigeria National League
- All six showed the common stored code `OPENFOOTBALL_IMPORT_FAILED`. The importer writes a more specific `last_error_detail` when the parser returns no valid fixtures.

## Root cause established from official upstream source files
The official OpenFootball `europe` files for all five 2026/27 European league-season paths exist on the upstream `master` branch. Their match rows use the valid format:
`Home Team 2-1 (1-0) Away Team`
The existing parser only recognized `Home Team v Away Team 2-1`, so it parsed zero match rows and raised `INVALID_OR_EMPTY_SEASON_FILE`.

The official Nigeria 2024/25 file exists in `openfootball/world`; it uses the supported `Home v Away 1-2` result layout but its standalone dates are numeric `DD.MM.` lines. The parser previously accepted only English weekday/month dates, so no Nigeria results were attached to a current date and the import also ended empty.

## Code changes on this branch
- Parse both score-before-away-team and `v`-separated Football.TXT result layouts.
- Preserve full-time and optional half-time scores.
- Parse both weekday/month dates and numeric `DD.MM.` date lines; the year rolls forward on a December-to-January transition for season files without an explicit date year.
- Add read-only public-safe failure reasons: source format not recognized, source file not found, upstream transient, other import error, or unknown. No raw detail or account/user/fixture identifiers are exposed.
- Add a one-time parser-version marker. After deployment, only rows that failed with the exact `INVALID_OR_EMPTY_SEASON_FILE` detail are requeued; existing fixture/result rows are not deleted. The normal bounded importer then re-fetches and idempotently upserts by stable source IDs.
- The per-run cap (3 files), OpenFootball cron slot, Europe geography rules, source IDs, 2024+ minimum season and existing model/coupon thresholds remain unchanged.

## Tests added
- European score-before-team rows with and without half-time score.
- Numeric date rollover from December 2024 to January 2025.
- One-time, idempotent retry of parser-empty failures only.

## Safety
- No API-Football key, request quota, bookmaker odds, forecasts, predictions, coupons, settlements, bankroll, or financial rows are touched.
- The retry only changes import queue/status metadata for OpenFootball rows with the exact previous parser-empty failure detail.
- Result rows remain source-isolated and are written through the existing stable-ID upsert path.

## Validation / deployment boundary
- Branch: `fix/openfootball-real-world-text-parser-20261230`
- Validation and Cloudflare Preview deployment are pending.
- Do not claim the six imports are fixed until Moneyball CI passes, the Worker is deployed, the importer cron reprocesses the queued entries, and production health confirms failed count decreased and imported result count increased.
