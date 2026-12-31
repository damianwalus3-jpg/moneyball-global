# CP-EUROPA-ONLY-ARCHIVE-WINDOW-2024-2026-12-28

## Why this checkpoint exists

The first 2025-vs-2024 sensitivity benchmark completed, but its extraction query read the shared worldwide archive. It included target fixtures and archive history from countries outside geographic Europe. That result is **not valid evidence for a EUROPA production decision** and must not be used to change the live history start.

## First mixed-scope benchmark (invalid for EUROPA)

- Run #52278194453 completed successfully as a process.
- It loaded 5,000 target fixtures and 33,021 archive result rows from the shared worldwide archive.
- Because target fixtures included multiple continents and archive rows included countries such as Zimbabwe, this is a mixed-geography sample.
- The diagnostic window comparison showed higher coverage with 2024, but the paired validation metrics did not consistently preserve quality; the diagnostic gate returned false.
- These figures are retained only as a record of the discovery. They are not reported as European results.

## Correction in this checkpoint

- Benchmark SQL now applies the project's geographic-Europe country allowlist to:
  1. archive totals,
  2. chronological target fixtures,
  3. historical context rows.
- The TypeScript benchmark runner independently applies the same \`isGeographicEuropeCountry\` policy to parsed target fixtures and archive history. The SQL predicate alone is not trusted.
- A tested helper \`filterGeographicEuropeRows\` is used by the benchmark runner.
- Tests retain Belgium, Wales, Åland Islands and Poland, while excluding Zimbabwe, Japan and UEFA-only geographic exclusions such as Turkey, Israel and Cyprus.
- History comparison remains 2025-01-01 versus 2024-01-01 on identical targets, 730-day recency weighting, up to 80 prior results per team, at least 10 matches for each side, 55% model coverage and strict pre-kickoff cutoff.

## Production status

- No production history start has been changed. EUROPA remains on its current 2025+ archived-history policy pending a valid Europe-only benchmark.
- No coupons, stakes, wallet rows or settlement records are changed.
- No synthetic or non-European match data is allowed into the corrected EUROPA benchmark.
- The mixed-scope run must not be used to make any production decision.

## Required gates

The corrected Europe-only benchmark must have at least 30 paired predictions in both validation and untouched holdout, must not worsen Brier by more than 0.01 in either block, and must not reduce coupon-pick hit rate in either block. Even a diagnostic PASS does not prove EV or ROI because the public result archive has no historical bookmaker prices. Any later production history-window extension requires a separate shadow run using genuinely fresh current bookmaker prices and EV.
