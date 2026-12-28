# CP-EUROPA-MINIMUM-10-VERIFIED-MATCHES — 2026-12-28

## User-selected policy

The EUROPA analysis and coupon path now requires **at least 10 prior verified
matches for each team**. Exactly 10 passes; 9 or fewer for either team fails.
The separate model-coverage gate remains at 55%.

This is a user-selected stricter data-quality rule, not a claim that increasing
the minimum automatically improves profitability.

## Scope of the code change

- Shared policy constant: \`MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES = 10\`.
- D1 EUROPA scan classifier rejects markets with fewer than 10 past verified
  matches for either team and continues to require >=55% model coverage.
- The scan's visible Polish rejection message reports the new threshold.
- Client-side EUROPA candidate selection checks the same threshold.
- The D1 coupon write route revalidates the same threshold for selected and
  retryable missing-odds / EV-rejected predictions. A fresh quote cannot
  rescue a prediction rejected for insufficient history.
- Old saved EUROPA predictions with 4–9 results are no longer coupon eligible.
- No changes to the Poisson formula, 55% coverage, P>65%, fresh prematch quote,
  EV>=+3%, calibration, bookmaker ordering, coupon leg counts or settlement.

## GLOBAL isolation

GLOBAL Beta is explicitly outside this policy and keeps its separate minimum
of 4 verified matches per team and 55% coverage. Its analysis-only disposition
and G3/G4/G6 gates are unchanged.

The D1 scan already skips the EUROPA market decision classifier for GLOBAL
analysis; the new helper is only applied to the European coupon eligibility
functions. The dedicated GLOBAL candidate path retains its four-match rule.

## Historical benchmark note

The existing checkpoint
\`docs/checkpoints/CP_MEGA_HISTORY_QUALITY_2026-12-20.md\` records a read-only
comparison of the baseline 4-match gate against 5, 6, 8 and 10. None of the
tested higher thresholds met the requirement to improve hit rate on both
validation and untouched holdout. The user nevertheless explicitly selected
10 as a stricter history-quality setting. Do not claim improved accuracy or
ROI until a new chronological backtest establishes it.

## Tests

- Exact boundary: 10/10 accepted, 9/10 rejected.
- Both home-side and away-side shortfalls rejected.
- Previously selected EUROPA predictions with 9/10 fail coupon eligibility.
- A fresh-quote retry cannot bypass the 10-match history rule.
- The isolated GLOBAL Beta path remains eligible on its existing 4+ history
  sample; its separate test remains unchanged.
