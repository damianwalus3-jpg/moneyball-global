# GLOBAL G3 — 5Dollar Community 12-month opening-price import and safe cron bootstrap — 2026-12-25

## Evidence and defect

- The production Worker confirmed `FIVEDOLLARFOOTBALL_API_KEY` is configured, but the owner-scoped import plan remained `not_started`; ordinary GLOBAL scans do not initialize this separate historical importer.
- The current Community Access documentation states a rolling 12-month results/odds history, 300 requests per hour and a maximum of 20 requests per minute, with Bet365 opening/closing/in-play markets. The plan is limited to the top-five leagues plus one chosen country pack. The configured country pack is Egypt. The standard odds-history tick endpoint is Ultra-only, so Community access must use the documented fixture closing field rather than `/odds/history`.
- The existing importer already discovers up to 364 days of Egypt Division 1 fixtures and restricts quote targets to 2026-01-01 onward. The defect was in `parseFiveDollarOpening1X2`: it rejected any authentic Bet365 `opened_at` earlier than 14 days before kickoff.
- The provider's docs specify that `closing` is the latest pre-match price before kickoff (for a fixture that has not kicked off, it is the latest pre-match price so far). The standard `/odds/history` tick endpoint is Ultra-only, so Community does not expose a timestamp for each closing price. G3 already has an established verified-closing path designed for this situation.

## Changes in this branch

- The importer now prefers the documented `closing` 1/X/2 for a fixture explicitly returned as `finished`. It stores no invented price timestamp; instead it records a deterministic triplet batch ID and explicit provider provenance so the existing verified-closing path can validate it. If closing is incomplete, a timestamped opening is accepted only when the original `opened_at` is within G3's existing 14-day pre-kickoff window.
- Added regression tests for completed-fixture closing triplets, no fabricated timestamp, exact provider endpoint/country/status/bookmaker provenance, and timestamped opening fallback within 14 days. G3's 14-day limit for ordinary timestamped prices remains unchanged.
- The FiveDollar scheduled importer can now initialize a `not_started` owner plan after the explicit user instruction to complete this project. It still requires a configured server-side Community secret, D1 bindings and exactly one enabled owner. It then advances one persisted batch per scheduled slot; it never creates predictions, coupons, settlements, wallet entries or EUROPA records.
- Increased each odds-import batch from 3 to 9 fixtures. Provider calls remain sequential with a 3.2-second inter-request delay, below the documented 20/minute limit. Four 15-minute slots per hour limit the normal batch ceiling to 36 fixture-odds calls per hour (plus bounded discovery requests), below the 300/hour Community cap.
- Updated the GLOBAL G3 UI explanation so it no longer claims a 14-day opening window.

## Production state before this branch deploys

- Both API keys and all four production D1 database bindings were healthy at the last inspected Worker health read; each D1 database had 27/27 migrations.
- The FiveDollar import plan was still `not_started`; no target fixtures or price rows had been imported by that plan.
- The latest production G4 audit after PR #630 recorded 77 fresh quote rows, 8 bookmakers and 7 complete 1X2 triplets, but just 1 qualifying same-day upcoming GLOBAL fixture. G4 remained `PARTIAL_INSUFFICIENT_GLOBAL_FIXTURE_COVERAGE`.
- G6 remained blocked: no official GLOBAL coupon, no dual-source verified coupon result and no GLOBAL settlement. Zero mismatches with zero settlements is not a pass.
- `GLOBAL_COUPON_GENERATION_ENABLED=false` remains unchanged. No thresholds, quote freshness rules, exact fixture matching, immutable odds locks or settlement controls were weakened.

## Verification required after merge/deploy

- Full Moneyball CI, all unit tests, type-check, production build, Cron handler validation and Wrangler dry-run.
- Production Cloudflare deploy and live health check.
- Confirm the scheduled FiveDollar importer transitions from `not_started` to `active/discover`, then reports actual matched Egypt targets and timestamped Bet365 triplets.
- Re-run the owner G3 audit after import; count validation and untouched-holdout quote samples independently. No gate may be declared PASS from mere successful import.
- Re-run G4 on a day with sufficient future GLOBAL fixture coverage.
- G6 still needs a controlled, genuine virtual GLOBAL coupon lifecycle after G3/G4 pass, including two-source result agreement and exactly-once wallet reconciliation.


### Important G3 interpretation
- The ordinary timestamped quote eligibility remains 14 days before kickoff. The FiveDollar Community path does not bypass that rule.
- Completed-fixture Bet365 `closing` values are treated via the pre-existing source-verified closing mechanism, not by manufacturing `price_timestamp`. The importer writes a common closing batch id for the exact 1/X/2 triplet; the G3 benchmark verifies the exact provider, endpoint, source docs, Egypt pack, finished fixture status, odds stage and bookmaker.
- Full tick history with per-tick `recorded_at` is Ultra-only and is not called by this Community importer.
