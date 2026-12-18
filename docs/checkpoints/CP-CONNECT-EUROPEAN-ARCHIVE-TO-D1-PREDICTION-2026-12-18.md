# CP — Connect European season archive to the D1 prediction engine
Date: 2026-12-18

## Goal
Use the shared Cloudflare D1 European season archive as an additional read-only source for the live D1 Poisson match scanner. This change is limited to point 1 of the prediction-quality plan.

## Runtime integration
- The main scan now reads the current user's verified `match_results` and the shared `mb_european_archive_fixtures` archive in parallel.
- The archive read is scoped to country/team search pairs present in the current scan. Both native-script and normalized transliterated team tokens are tried; the full European archive is never loaded.
- SQL ranks the latest ten appearances per country/team pair. The model additionally checks that every archive row country matches the target domestic fixture country, so same-named clubs from other countries cannot contaminate the form. Known-country owner-verified rows from a different country are also excluded. For fixtures labelled World/UEFA, archive rows are not guessed; existing verified user history remains usable.
- SQL ranks appearances by archived team and retrieves at most the latest 10 eligible fixtures per archived team.
- The archive is queried only for a 240-day window ending before the latest target kickoff; each team's model summary additionally applies its own strict kickoff cutoff and the same 240-day maximum age.
- Only completed API-Football fixtures with `FT`, `AET` or `PEN` status and complete `score.fulltime` (regulation-time) scores are admitted. No unfinished fixtures, missing scores, penalty-shoot-out totals or extra-time totals are used.
- Current scan fixtures marked `World` or international/unknown are intentionally not broadened to all countries. A country cannot safely be inferred from a UEFA fixture's label; this prevents same-named clubs from different countries being mixed.
- Existing user-verified history takes precedence when an archive row is the same fixture (ordered team names and kickoff within four hours). This prevents duplicate match weighting, including provider differences in score representation.
- No write or mutation is performed on the archive tables; this is a read-only model integration.

## Prediction evidence
- The D1 Poisson engine now records the source type of each recent result and counts archive versus user-verified matches in its team-form summary.
- Each new prediction's `data_coverage` reports `history_source`, `history_lookback_days`, and archive-match counts for both teams.
- The scan response includes archive rows read, rows added after duplicate protection, duplicates ignored and the number of archive team-history samples actually consumed by the predictions.
- The Matches scan report displays those diagnostics.

## Deliberately unchanged
- Poisson formula and home advantage.
- Minimum four historical matches per team and 55% model coverage.
- Prediction threshold >65% and EV >= +3%.
- Fresh confirmed prematch bookmaker quote requirements and first-confirmed odds lock.
- Coupon generation rules, stakes, package sizes and settlement logic.
- No additional API-Football requests are made by this integration; it reads existing shared D1 data only.

## Files
- `server/utils/d1-european-archive-history.ts` — scoped archive lookup, score/status validation, deduplication and merge.
- `server/utils/d1-european-archive-history.test.ts` — tests for country/team scoping, finished 90-minute results and duplicate protection.
- `server/utils/d1-prediction-engine.ts` — source provenance, kickoff cutoff and lookback support.
- `src/lib/d1-prediction-engine.test.ts` — tests for strict as-of cutoffs and archive provenance.
- `server/routes/api/d1/scan/run.post.ts` — live D1 scan integration and diagnostics.
- `src/lib/d1-api.ts`, `src/routes/_authenticated/mecze.tsx` — typed and visible scan diagnostics.

## Verification and production deployment
- PR #288 merged to `main` on 2026-12-18.
- Production merge commit: `098d635bbf3c782d47814e48a8589c60cc58d7ca`.
- Full Moneyball CI: SUCCESS (run 50292426750).
- Cloudflare Worker deployment: SUCCESS (run 50292426701).
- Production health check: 4/4 D1 databases ready; each database has 11/11 migrations and no missing tables.
- Public Worker login page and `/api/d1/health` were checked after deployment. The owner-authenticated archive/backtest endpoints require an active session; actual archive use by a signed-in scan must be confirmed from its scan report.
- This change did not write or mutate coupon, bankroll, odds or prediction history rows. The archive is queried read-only by the scan.
