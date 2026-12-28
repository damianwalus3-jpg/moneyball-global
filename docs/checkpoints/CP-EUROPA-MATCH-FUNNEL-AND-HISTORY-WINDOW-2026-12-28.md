# CP-EUROPA-MATCH-FUNNEL-AND-HISTORY-WINDOW-2026-12-28

## Purpose

Make the EUROPA match scan observable end to end and make the archive benchmark use exactly the same history eligibility rule as the live coupon gate. Measure a possible extension of archived form from 2025-01-01 to 2024-01-01 without changing production history until paired validation proves it safe.

## Current production policy (unchanged)

- At least 10 distinct, verified prior results for each team.
- Model history coverage must be at least 55%.
- Model probability must be strictly above 65%.
- A fresh, confirmed bookmaker quote is required.
- Expected value must be at least +3%.
- Only upcoming pre-match fixtures are eligible for the live coupon funnel.
- EUROPA remains separate from GLOBAL.

A fixture may receive a calculated research/model forecast while still being ineligible for a coupon. The scan must preserve that rejection reason rather than force a coupon selection.

## Changes in this checkpoint

1. Shared helper \`hasEuropeanCouponHistory\` centralizes the 10/10 + 55% history gate. Both the market classifier and EUROPA scan counters use the same helper.
2. The scan response now reports \`fixture_coverage.european_coupon_history_gate\`:
   - required per-team history and coverage;
   - pre-match fixtures with coupon-ready history;
   - pre-match fixtures blocked by the history gate;
   - up to ten blocked fixture examples with home/away history counts and coverage.
   This is reporting-only: it does not lower or alter any selection criteria.
3. The chronological European archive evaluator uses the shared production minimum (10) instead of an outdated literal minimum (4).
4. The MEGA history-quality sweep compares 12/15/20 against a 10-match baseline.
5. The read-only benchmark compares 2025-01-01 and 2024-01-01 history windows on identical target fixtures, using 730-day recency weighting, an 80-result cap, strict pre-kickoff cutoff, 10-match history and 55% coverage.
6. The target fixtures remain 2025+; only historical context is extended to 2024 for this benchmark.

## Validation

- Moneyball CI on branch head \`f021baaa9ff367bb6bd17efc74ec0a0f38315802\`: SUCCESS.
- Cloudflare Workers PR preview build on the same head: SUCCESS.
- Read-only production archive benchmark: QUEUED at last checkpoint update.
- The 2024 production history start has **not** been changed. A benchmark PASS is not a profit/ROI claim; no historical bookmaker odds are available in the public results archive.
- No production coupons, wallet rows, stakes or settlements are modified by this work.

## Decision rule

Only consider moving the production European archive history start to 2024 after:
- at least 30 paired forecasts in validation and 30 in untouched chronological holdout;
- no material Brier deterioration (maximum +0.01 versus the 2025 baseline);
- coupon-pick hit rate does not fall in either validation or untouched holdout.

Even a diagnostic PASS requires a separate production shadow check with genuinely fresh bookmaker prices and EV before any live history-source change.
